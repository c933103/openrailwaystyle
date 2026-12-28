"""Strict, one-record-at-a-time rewrites shared by internal cache and artifact staging."""
import gzip
import io
import json
import math


class StageError(ValueError):
    def __init__(self, code, feed_id=None):
        super().__init__(code)
        self.feed_id = feed_id


def require(condition, code):
    if not condition:
        raise StageError(code)


def parse_json(data):
    """Apply the same strict JSON checks to metadata and individual feed records."""
    def pairs(items):
        result={}
        for key,value in items:
            if key in result:raise ValueError('duplicate_field')
            result[key]=value
        return result
    def finite(text):
        value=float(text)
        if not math.isfinite(value):raise ValueError('nonfinite_number')
        return value
    def invalid_constant(_):raise ValueError('nonfinite_number')
    try:return json.loads(data,object_pairs_hook=pairs,parse_float=finite,parse_constant=invalid_constant)
    except (ValueError, UnicodeError, RecursionError): raise StageError('invalid_json') from None


class FeedJSON:
    """Frame one JSON value at a time; the strict decoder validates every frame.

    Top-level arrays are consumed by the caller, so geometry/profile records do
    not accumulate. A single oversized record still obeys the worker memory cap.
    Only JSON whitespace is accepted, including across UTF-8 chunk boundaries.
    """
    def __init__(self, source, chunk_size=64*1024):
        self.source, self.chunk_size = source, chunk_size
        self.buffer, self.position = '', 0

    def peek(self):
        if self.position == len(self.buffer):
            try: self.buffer, self.position = self.source.read(self.chunk_size), 0
            except UnicodeError: raise StageError('invalid_json') from None
        return self.buffer[self.position:self.position+1]

    def whitespace(self):
        while (char := self.peek()) and char in ' \t\r\n': self.position += 1
        return char

    def take(self, expected):
        require(self.whitespace() == expected, 'invalid_json')
        self.position += 1

    def value(self):
        first = self.whitespace()
        require(bool(first), 'invalid_json')
        parts, depth, quoted, escaped = [], 0, False, False
        structured, string = first in '[{', first == '"'
        while self.peek():
            start = self.position
            while self.position < len(self.buffer):
                char = self.buffer[self.position]
                if not structured and not string and char in ' \t\r\n,:]}':
                    parts.append(self.buffer[start:self.position])
                    return parse_json(''.join(parts))
                self.position += 1
                if quoted:
                    if escaped: escaped = False
                    elif char == '\\': escaped = True
                    elif char == '"':
                        quoted = False
                        if string:
                            parts.append(self.buffer[start:self.position])
                            return parse_json(''.join(parts))
                elif char == '"': quoted = True
                elif char in '[{': depth += 1
                elif char in ']}':
                    depth -= 1
                    if depth == 0 and structured:
                        parts.append(self.buffer[start:self.position])
                        return parse_json(''.join(parts))
            parts.append(self.buffer[start:self.position])
        return parse_json(''.join(parts))


def rewrite(source, target, source_metadata, url_columns, *, request=None, observe=None):
    """Validate and publish a feed without materializing its complete JSON tree."""
    lengths = {}
    required_arrays = {'routes', 'agencies', 'segments'}
    seen, arrays, failure = set(), set(), None
    def validate(condition, code):
        # Finish strict parsing even if an earlier field has invalid semantics.
        # A later duplicate/nonfinite field must still be diagnosed as bad JSON.
        nonlocal failure
        if not condition and failure is None: failure = code
    def emit(output, value):
        json.dump(value, output, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
    with target.open('wb') as raw:
        reader = FeedJSON(source)
        with gzip.GzipFile(filename='', mode='wb', fileobj=raw, compresslevel=9, mtime=0) as compressed:
            with io.TextIOWrapper(compressed, encoding='utf-8') as output:
                reader.take('{'); output.write('{')
                if reader.whitespace() != '}':
                    while True:
                        key = reader.value()
                        require(isinstance(key, str) and key not in seen, 'invalid_json')
                        if seen: output.write(',')
                        seen.add(key); emit(output, key); output.write(':'); reader.take(':')
                        if reader.whitespace() == '[':
                            validate(key != 'source', 'invalid_feed_shape')
                            arrays.add(key); reader.take('['); output.write('[')
                            count = 0
                            if reader.whitespace() != ']':
                                while True:
                                    item = reader.value()
                                    if key in {'agencies', 'routes'}:
                                        validate(isinstance(item, dict), 'invalid_feed_shape')
                                        if isinstance(item, dict): item = url_columns(item)
                                    if observe: observe(key, item)
                                    if count: output.write(',')
                                    emit(output, item); count += 1
                                    if reader.whitespace() == ']': break
                                    reader.take(',')
                            reader.take(']'); output.write(']')
                            lengths[key] = count
                        else:
                            item = reader.value()
                            validate(key not in required_arrays, 'invalid_feed_shape')
                            if key == 'source':
                                validate(isinstance(item, dict), 'invalid_feed_shape')
                                if isinstance(item, dict):
                                    if request is not None:
                                        validate(all(item.get(name) == request[name] for name in ('id', 'sha256', 'service_date')), 'feed_identity_mismatch')
                                    item = source_metadata(item)
                            if observe: observe(key, item)
                            emit(output, item)
                        if reader.whitespace() == '}': break
                        reader.take(',')
                reader.take('}')
                require(not reader.whitespace(), 'invalid_json')
                validate('source' in seen and required_arrays <= arrays, 'invalid_feed_shape')
                if failure: raise StageError(failure)
                output.write('}\n')
    return lengths
