#!/usr/bin/env python3
"""Compile a licensed GTFS feed into auditable, directional segment profiles.

The output is timetable data, not an OSM match or straight-line map geometry.
Use an already downloaded ZIP; this command makes no network requests.
"""
import argparse
import csv
from collections import defaultdict
import datetime as dt
import hashlib
from functools import lru_cache
import io
from itertools import chain, groupby, islice
import json
from pathlib import Path
import re
import sys
import zipfile
from zoneinfo import ZoneInfo


MAX_EXPANDED_BYTES = 2_000_000_000
MAX_TABLE_BYTES = 512_000_000
MAX_TABLE_ROWS = 3_000_000
MAX_TRIP_STOP_ROWS = 10_000
# The stop index may occupy up to one third of the isolated 3 GB worker.
# Count the actual retained records, strings, lists and dictionaries.
MAX_STOP_INDEX_BYTES = 1_000_000_000
MAX_PRIOR_DAYS = 366


def seconds(value):
    if not value:
        return None
    # Some feeds pad CSV time values; keep blank/malformed values explicit.
    match = re.fullmatch(r"(\d+):([0-5]\d):([0-5]\d)", value.strip())
    if not match:
        raise ValueError(f"Invalid GTFS time {value!r}")
    return int(match[1]) * 3600 + int(match[2]) * 60 + int(match[3])


def calendar_date(value):
    """Canonical GTFS date for range comparisons and exception lookup."""
    day = value.strip() if isinstance(value, str) else ''
    if len(day) == 8 and day.isascii() and day.isdigit():
        try:
            dt.date(int(day[:4]), int(day[4:6]), int(day[6:]))
        except ValueError:
            pass
        else:
            return day
    raise ValueError('Invalid GTFS date')


class CalendarWindowError(ValueError):
    """Only validated bounds and the selected date may reach the public diagnostic."""
    def __init__(self, reason, date, **bounds):
        fields = [f'selected={date.isoformat()}']
        fields.extend(f'{key}={value if value is not None else "unknown"}' for key,value in bounds.items())
        super().__init__(f'{reason} [{", ".join(fields)}]')


def _scan(z, name):
    if name not in z.namelist():
        return []
    if z.getinfo(name).file_size > MAX_TABLE_BYTES:
        raise ValueError(f"GTFS table {name} exceeds expanded byte budget")
    with z.open(name) as file:
        yield from csv.DictReader(io.TextIOWrapper(file, encoding="utf-8-sig", newline=""))


def read(z, name):
    for number, row in enumerate(_scan(z, name), 1):
        if number > MAX_TABLE_ROWS:
            raise ValueError(f"GTFS table {name} exceeds row budget")
        yield row


class CalendarExceptions:
    """Project a dated feed onto the services and days its trips can use.

    Keep each service's full validity range but only the overrides in the
    maximum departure window. A bit represents the selected day or one of
    its predecessors. The last explicit override still wins, in file order.
    """
    def __init__(self, z, date, calendar, services):
        if len(services) > MAX_TABLE_ROWS:
            raise ValueError("GTFS calendar exceeds retained service budget")
        days = {(date-dt.timedelta(days=i)).strftime('%Y%m%d'): 1 << i
                for i in range(min(date.toordinal(), MAX_PRIOR_DAYS+1))}
        self.bounds = {}
        self.overrides = {}
        self.invalid = 0
        missing = services.difference(calendar)
        found = False
        # The ordinary row bound applies to tables retained as rows. Here
        # the byte limit remains in force and no input rows are retained.
        for row in _scan(z, 'calendar_dates.txt'):
            found = True
            key, day, kind = row['service_id'], row['date'], row['exception_type']
            if key in services:
                day = calendar_date(day)
            flag = days.get(day, 0)
            if kind not in ('1', '2'):
                self.invalid |= flag
            if key not in services:
                continue
            missing.discard(key)
            if kind == '1':
                limits = self.bounds.get(key)
                if limits is None:
                    self.bounds[key] = [day, day]
                elif day < limits[0]:
                    limits[0] = day
                elif day > limits[1]:
                    limits[1] = day
            if flag:
                specified, active = self.overrides.get(key, (0, 0))
                self.overrides[key] = (specified | flag, active | flag if kind == '1' else active & ~flag)
        if not calendar and not found:
            raise CalendarWindowError("No service calendar", date)
        if missing:
            raise CalendarWindowError("Trip references an absent service calendar", date)

    def apply(self, prior_days, ids):
        flag = 1 << prior_days
        if self.invalid & flag:
            raise ValueError("Invalid calendar exception")
        for key, (specified, active) in self.overrides.items():
            if active & flag:
                ids.add(key)
            elif specified & flag:
                ids.discard(key)


class StopTime:
    """Only the stop fields used by profiles, geometry and matching evidence."""
    __slots__ = ('stop_id', 'stop_sequence', 'departure_time',
                 'shape_dist_traveled', 'pickup_type', 'drop_off_type')

    def __getitem__(self, name):
        return getattr(self, name)

    def get(self, name, default=None):
        return getattr(self, name, default)


def stop_index(z, trips):
    times = defaultdict(list)
    strings = {}
    size = 0

    def shared(value):
        nonlocal size
        if value is None or value in strings:
            return strings.get(value)
        size += sys.getsizeof(value)
        # Bound the deduplication index even if every value is distinct.
        if len(strings) < 65_536:
            strings[value] = value
        return value

    for row in _scan(z, 'stop_times.txt'):
        trip_id = row['trip_id']
        if trip_id not in trips:
            continue
        seq = times[trip_id]
        if not seq:
            size += sys.getsizeof(trip_id) + sys.getsizeof(seq)
        if len(seq) >= MAX_TRIP_STOP_ROWS:
            raise ValueError("GTFS trip exceeds retained stop-row budget")
        stop = StopTime()
        for field in StopTime.__slots__:
            if field in row:
                setattr(stop, field, shared(row[field]))
        previous = sys.getsizeof(seq)
        seq.append(stop)
        size += sys.getsizeof(stop) + sys.getsizeof(seq) - previous
        if size + sys.getsizeof(times) + sys.getsizeof(strings) > MAX_STOP_INDEX_BYTES:
            raise ValueError("GTFS retained stop index exceeds byte budget")
    return times


def rail_type(value):
    number = int(value)
    return number in (0, 1, 2, 5, 7, 12, 1400) or 100 <= number < 200 or 400 <= number < 500 or 900 <= number < 1000


def canonical_routes(routes, trips, times, stops):
    """Consolidate calendar/direction IDs only within a connected service.

    Agency + reference + mode + colour scopes identity. Routes in disconnected
    networks retain separate IDs even when their short names are identical.
    A shared parent station supplies the connection; names alone never do.
    """
    groups, served = defaultdict(list), defaultdict(set)
    for trip_id, trip in trips.items():
        for row in times.get(trip_id, []):
            stop = stops[row['stop_id']]
            served[trip['route_id']].add(stop.get('parent_station', '').strip() or row['stop_id'])
    for key, route in routes.items():
        label = route.get('route_short_name', '').strip() or route.get('route_long_name', '').strip() or key
        groups[(route.get('agency_id', ''), label, route['route_type'], route.get('route_color', ''))].append(key)
    aliases, out = {}, {}
    for members in groups.values():
        parent = {key: key for key in members}
        def find(key):
            while parent[key] != key:
                parent[key] = parent[parent[key]]
                key = parent[key]
            return key
        station_routes = {}
        for key in sorted(members):
            for station in served[key]:
                if station in station_routes:
                    a, b = sorted((find(key), find(station_routes[station])))
                    parent[b] = a
                station_routes[station] = key
        components = defaultdict(list)
        for key in members:
            components[find(key)].append(key)
        for component in components.values():
            ident = min(component)
            out[ident] = {**routes[ident], 'source_route_ids': sorted(component)}
            expiries=[routes[key]['valid_until'] for key in component if 'valid_until' in routes[key]]
            if expiries:out[ident]['valid_until']=max(expiries)
            for key in component:
                aliases[key] = ident
    for trip in trips.values():
        trip['route_id'] = aliases[trip['route_id']]
    return out


def service_start(date, timezone):
    # GTFS measures service times from local noon minus twelve elapsed hours.
    return dt.datetime.combine(date, dt.time(12), timezone).timestamp() - 43200


def local_boundary(date, value, timezone):
    offset = seconds(value)
    naive = dt.datetime.combine(date, dt.time()) + dt.timedelta(seconds=offset)
    candidates = {naive.replace(tzinfo=timezone, fold=fold).timestamp() for fold in (0, 1)
                  if dt.datetime.fromtimestamp(naive.replace(tzinfo=timezone, fold=fold).timestamp(), timezone).replace(tzinfo=None) == naive}
    if len(candidates) != 1:
        raise ValueError("Reference window has an ambiguous or nonexistent DST boundary")
    return candidates.pop()


# This changes only the representation of an internal audit, never which
# workings are counted. Keep small feeds and standalone compilations readable.
PLAIN_AUDIT_ROWS = 32768


def collect_stop_pairs(segments, compact):
    """Losslessly index repeated stop pairs in the internal worldwide shards."""
    rows = iter(segments)
    plain = list(islice(rows, PLAIN_AUDIT_ROWS + 1)) if compact else list(rows)
    if len(plain) <= PLAIN_AUDIT_ROWS or not compact:
        return {'unmapped_segments': plain}
    tables, pairs, groups = [], [], []
    profile_ids, pair_ids = {}, {}
    current = None
    for row in chain(plain, rows):
        # Tables are finalized before admission. Retaining each referenced
        # table keeps its object identity live even after a cache eviction.
        table = row['profiles']
        table_id = profile_ids.get(id(table))
        if table_id is None:
            table_id = profile_ids[id(table)] = len(tables)
            tables.append(table)
        lo, hi = row['stops']
        directions = tuple(row['expected_directions'])
        key = lo, hi, directions, table_id
        pair_id = pair_ids.get(key)
        if pair_id is None:
            pair_id = pair_ids[key] = len(pairs)
            pairs.append([lo, hi, list(directions), table_id])
        group = row['route_id'], row['agency_id'], row['valid_until']
        if group != current:
            current = group
            groups.append([*group, []])
        groups[-1][3].append(pair_id)
    return {'unmapped_format': 'stop-pairs-v1', 'unmapped_groups': groups,
            'unmapped_pairs': pairs, 'unmapped_profiles': tables}


def unmapped_count(feed):
    if 'unmapped_format' not in feed:
        return len(feed.get('unmapped_segments', []))
    if feed['unmapped_format'] != 'stop-pairs-v1' or 'unmapped_segments' in feed:
        raise ValueError('Invalid unmapped audit format')
    return sum(len(group[3]) for group in feed['unmapped_groups'])


class AuditCounts:
    """Bounded cache summary. Index arrays and their targets may arrive in any order."""
    def __init__(self):
        self.format = None
        self.rows = 0
        self.max_pair = self.max_profile = -1

    @staticmethod
    def index(value):
        if type(value) is not int or value < 0:
            raise ValueError('Invalid unmapped audit index')
        return value

    def observe(self, key, value):
        if key == 'unmapped_format':
            if value != 'stop-pairs-v1':
                raise ValueError('Invalid unmapped audit format')
            self.format = value
        if key == 'unmapped_groups':
            if not isinstance(value, list) or len(value) != 4 or not isinstance(value[3], list):
                raise ValueError('Invalid unmapped group')
            for index in value[3]:
                self.max_pair = max(self.max_pair, self.index(index))
            self.rows += len(value[3])
        if key == 'unmapped_pairs':
            if not isinstance(value, list) or len(value) != 4:
                raise ValueError('Invalid unmapped pair')
            self.max_profile = max(self.max_profile, self.index(value[3]))

    def count(self, lengths):
        required = {'unmapped_groups', 'unmapped_pairs', 'unmapped_profiles'}
        if 'unmapped_format' in lengths:
            raise ValueError('Invalid unmapped audit format')
        if self.format is None and required.isdisjoint(lengths):
            return lengths.get('unmapped_segments', 0)
        if self.format is None or not required <= lengths.keys() or 'unmapped_segments' in lengths:
            raise ValueError('Invalid unmapped audit format')
        if self.max_pair >= lengths['unmapped_pairs'] or self.max_profile >= lengths['unmapped_profiles']:
            raise ValueError('Invalid unmapped audit index')
        return self.rows


def unmapped_rows(feed):
    """Recover the ordinary ordered audit without turning it into map geometry."""
    if 'unmapped_format' not in feed:
        yield from feed.get('unmapped_segments', ())
        return
    unmapped_count(feed)  # Reject ambiguous versions before decoding.
    def read(values, index):
        if type(index) is not int or not 0 <= index < len(values):
            raise ValueError('Invalid unmapped audit index')
        return values[index]
    for route, agency, expiry, indices in feed['unmapped_groups']:
        for index in indices:
            lo, hi, directions, table = read(feed['unmapped_pairs'], index)
            yield {'route_id':route, 'agency_id':agency, 'stops':[lo,hi], 'valid_until':expiry,
                   'expected_directions':directions, 'profiles':read(feed['unmapped_profiles'], table)}


def compile_feed(path, config, date, geometry=False, matching_evidence=False):
    date = dt.date.fromisoformat(date)
    # Explicit offline opt-in, never enabled by provider/catalogue metadata.
    evidence_module = None
    identity_audit_reason = None
    if matching_evidence:
        import importlib.util
        spec = importlib.util.spec_from_file_location("timetable_evidence", Path(__file__).with_name("timetable_evidence.py"))
        evidence_module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(evidence_module)

    def keyed(rows, key, keep=lambda row: True):
        nonlocal identity_audit_reason
        out, seen, retained_bytes = {}, set(), 0
        for row in rows:
            # Audit feed-wide identity before filtering, with independent bounds.
            # Once incomplete, drop audit state and preserve the legacy compile.
            if evidence_module and identity_audit_reason is None:
                ident = key(row) if callable(key) else row.get(key)
                limits = evidence_module.LIMITS
                if not isinstance(ident, str) or not ident or len(ident) > limits['string_bytes']:
                    identity_audit_reason = 'invalid_source_id'
                elif ident in seen:
                    identity_audit_reason = 'duplicate_source_id'
                else:
                    size = len(ident.encode('utf-8'))
                    if size > limits['string_bytes'] or len(seen) >= limits['source_ids'] or retained_bytes + size > limits['source_id_bytes']:
                        identity_audit_reason = 'source_id_audit_limit'
                    else:
                        seen.add(ident)
                        retained_bytes += size
                if identity_audit_reason:
                    seen.clear()
            # Keep the pre-existing filter-before-key behavior, including for
            # irrelevant malformed rows, regardless of evidence availability.
            if keep(row):
                ident = key(row) if callable(key) else row[key]
                out[ident] = row
        return out
    z = zipfile.ZipFile(path)
    if sum(info.file_size for info in z.infolist()) > MAX_EXPANDED_BYTES:
        z.close()
        raise ValueError("GTFS feed exceeds expanded byte budget")
    feed = list(read(z, "feed_info.txt"))
    attributions = list(read(z, 'attributions.txt'))
    lo, hi = None, None
    if feed:
        lo, hi = feed[0].get("feed_start_date"), feed[0].get("feed_end_date")
        if lo:
            lo = calendar_date(lo)
        if hi:
            hi = calendar_date(hi)
        if lo and date.strftime("%Y%m%d") < lo:
            raise CalendarWindowError("Selected date is outside the feed's validity", date, feed_start=lo)
    agencies = keyed(read(z, "agency.txt"), lambda r: r.get("agency_id") or "single-agency")
    if not agencies:
        raise ValueError("Missing agency metadata")
    routes = keyed(read(z, "routes.txt"), "route_id", lambda r: rail_type(r["route_type"]))
    trips = keyed(read(z, "trips.txt"), "trip_id", lambda r: r["route_id"] in routes)
    stops = keyed(read(z, "stops.txt"), "stop_id")
    calendar = keyed(read(z, "calendar.txt"), "service_id")
    exceptions = CalendarExceptions(z, date, calendar, {t['service_id'] for t in trips.values()})

    days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
    times = stop_index(z, trips)
    frequencies = defaultdict(list)
    for row in read(z, "frequencies.txt"):
        if row["trip_id"] in trips:
            frequencies[row["trip_id"]].append(row)
    excluded = {trip_id for trip_id, sequence in times.items() if any(stops[r['stop_id']].get('platform_code') in config.get('exclude_platform_codes', []) for r in sequence)}
    trips = {key: value for key,value in trips.items() if key not in excluded}
    rail_services = {trip['service_id'] for trip in trips.values()}
    for key in rail_services:
        if key in calendar:
            for field in ('start_date', 'end_date'):
                calendar[key][field] = calendar_date(calendar[key].get(field))
    horizons = [row['end_date'] for key,row in calendar.items() if key in rail_services]
    horizons += [bounds[1] for key,bounds in exceptions.bounds.items() if key in rail_services]
    if not horizons:
        raise CalendarWindowError('No retained rail service calendar horizon', date)
    # Unrelated bus calendars and feed-wide metadata cannot make an obsolete
    # rail timetable look like a newly verified zero-frequency service.
    horizon = max(horizons)
    # GTFS permits hours beyond 24 (including beyond 48). Include every prior
    # service day that can contribute; one previous day is not sufficient.
    route_times = defaultdict(int)
    for key in trips:
        sequence=sorted(times[key],key=lambda row:int(row['stop_sequence']))
        known=[seconds(row.get('departure_time')) for row in sequence if row.get('departure_time')]
        trip_time=max(known,default=0)
        if known and sequence[0].get('departure_time'):
            anchor=max(known)-seconds(sequence[0]['departure_time'])
            trip_time=max(trip_time,max((seconds(r.get('end_time'))+anchor for r in frequencies[key]),default=0))
        route_times[trips[key]['route_id']]=max(route_times[trips[key]['route_id']],trip_time)
        trips[key]['_max_time']=trip_time
    max_time=max(route_times.values(),default=0)
    prior_days = max(1, max_time//86400+1)
    if prior_days > MAX_PRIOR_DAYS:
        raise ValueError('Service time exceeds one-year processing budget')
    last_calendar_day=dt.datetime.strptime(min(hi,horizon) if hi else horizon,'%Y%m%d').date()
    if date>last_calendar_day+dt.timedelta(days=max_time//86400):
        reason = ("Selected date is outside the feed's validity (beyond the service calendar horizon)"
                  if hi else "Selected date is beyond the declared service calendar horizon")
        # These are independent upper bounds. A long trip may end earlier
        # than the service that supplied the latest calendar date.
        raise CalendarWindowError(reason, date, feed_end=hi or None, rail_end=horizon, max_spill_days=max_time//86400)
    service_starts={key:row['start_date'] for key,row in calendar.items() if key in rail_services}
    service_ends={key:row['end_date'] for key,row in calendar.items() if key in rail_services}
    for key,(first,last) in exceptions.bounds.items():
        if key in rail_services:
            service_starts[key]=min(service_starts.get(key,first),first)
            service_ends[key]=max(service_ends.get(key,last),last)
    service_days_start={key:dt.datetime.strptime(max(lo,start) if lo else start,'%Y%m%d').date() for key,start in service_starts.items()}
    service_days_end={key:dt.datetime.strptime(min(hi,end) if hi else end,'%Y%m%d').date() for key,end in service_ends.items()}
    expired_routes={trip['route_id'] for trip in trips.values()}
    future_routes=set(expired_routes)
    for key in expired_routes:routes[key]['valid_until']=0
    # Capture constituent validity before replacing calendar-specific route IDs.
    for trip in trips.values():
        key=trip['route_id'];route=routes[key]
        agency_id=route.get('agency_id') or (next(iter(agencies)) if len(agencies)==1 else None)
        if agency_id not in agencies:raise ValueError('Ambiguous route agency')
        timezone=ZoneInfo(agencies[agency_id]['agency_timezone'])
        end=service_days_end.get(trip['service_id'])
        start=service_days_start.get(trip['service_id'])
        trip['_calendar_until']=service_start(end,timezone)+max(86400,trip['_max_time'])-.001 if end else 0
        trip['_calendar_expired']=end is None or date>end+dt.timedelta(days=trip['_max_time']//86400)
        trip['_calendar_future']=start is None or date<start
        route['valid_until']=max(route['valid_until'],trip['_calendar_until'])
        if not trip['_calendar_expired']:expired_routes.discard(key)
        if not trip['_calendar_future']:future_routes.discard(key)
    expired_patterns=sum(trip['_calendar_expired'] for trip in trips.values())
    future_patterns=sum(trip['_calendar_future'] for trip in trips.values())
    if all(trip['_calendar_expired'] or trip['_calendar_future'] for trip in trips.values()):
        # Report the actual gap between patterns, using each trip's own
        # service and overnight allowance. Do not retain more per-trip state.
        previous = max((end + dt.timedelta(days=trip['_max_time']//86400)
                        for trip in trips.values() if trip['_calendar_expired']
                        and (end := service_days_end.get(trip['service_id']))), default=None)
        following = min((start for trip in trips.values() if trip['_calendar_future']
                         and (start := service_days_start.get(trip['service_id']))), default=None)
        if expired_patterns==len(trips):
            reason = 'Selected date is beyond every retained rail service calendar horizon'
        elif future_patterns==len(trips):
            reason = 'Selected date is before every retained rail service calendar start'
        else:
            reason = 'Selected date is outside every retained rail service calendar'
        raise CalendarWindowError(reason, date, latest_trip_day=previous, next_trip_day=following)
    matching_identity = evidence_module.capture_identity(routes, trips) if evidence_module and identity_audit_reason is None else None
    if config.get('canonical_routes'):
        routes = canonical_routes(routes, trips, times, stops)
    service_days = [date-dt.timedelta(days=i) for i in range(prior_days+1)]
    active = {}
    for offset,day in enumerate(service_days):
        value = day.strftime('%Y%m%d')
        if (lo and value < lo) or (hi and value > hi):
            active[day] = set()
            continue
        ids = {key for key, row in calendar.items() if row['start_date'] <= value <= row['end_date'] and row[days[day.weekday()]] == '1'}
        exceptions.apply(offset, ids)
        active[day] = ids
    del exceptions

    # These depend on the feed, local date and agency, never the trip. Keep
    # both caches local to this compilation, shared by selection and counting.
    boundaries, origins = {}, {}

    def windows_for_agency(agency_id, timezone):
        if agency_id not in boundaries:
            windows = {key: (local_boundary(date, p["start"], timezone),
                             local_boundary(date, p["end"], timezone))
                       for key, p in config["profiles"].items()}
            if any(end <= start for start, end in windows.values()):
                raise ValueError("Reference windows must have positive duration")
            boundaries[agency_id] = windows
        return boundaries[agency_id]

    def contributor(trip_id, trip, sequence, timezone, windows):
        first = seconds(sequence[0].get("departure_time"))
        contributions = {}

        def contribution(departure):
            if departure in contributions:
                return contributions[departure]
            counts = {p: 0.0 for p in windows}
            unknown, estimated = set(), set()
            for day in service_days:
                if trip["service_id"] not in active[day]:
                    continue
                if (day, timezone) not in origins:
                    origins[day, timezone] = service_start(day, timezone)
                origin = origins[day, timezone]
                if departure is None or (frequencies[trip_id] and first is None):
                    unknown.update(windows)
                    continue
                if not frequencies[trip_id]:
                    timestamp = origin + departure
                    for profile, (start, end) in windows.items():
                        if start <= timestamp < end:
                            counts[profile] += 1
                    continue
                held = []
                for frequency in frequencies[trip_id]:
                    start, end = seconds(frequency["start_time"]), seconds(frequency["end_time"])
                    headway = int(frequency["headway_secs"])
                    exact = frequency.get("exact_times") or "0"
                    if start is None or end is None or end <= start or headway <= 0 or exact not in ("0", "1"):
                        raise ValueError("Invalid frequency interval")
                    if any(start < other_end and end > other_start for other_start, other_end in held):
                        raise ValueError("Overlapping frequency intervals")
                    held.append((start, end))
                    anchor = departure - first
                    if exact == "1":
                        for event in range(start, end, headway):
                            timestamp = origin + event + anchor
                            for profile, (begin, finish) in windows.items():
                                if begin <= timestamp < finish:
                                    counts[profile] += 1
                    else:
                        for profile, (begin, finish) in windows.items():
                            overlap = max(0, min(finish, origin + end + anchor) - max(begin, origin + start + anchor))
                            if overlap:
                                counts[profile] += overlap / headway
                                estimated.add(profile)
            contributions[departure] = counts, unknown, estimated
            return contributions[departure]

        return contribution

    # Reconciliation uses only workings which can contribute to the selected
    # windows, including extended-hour departures from prior service days.
    # Reuse the counting function rather than a second calendar approximation.
    eligible = set()
    if geometry:
        for trip_id, trip in trips.items():
            if trip['_calendar_expired'] or trip['_calendar_future']:
                continue
            route = routes[trip['route_id']]
            agency_id = route.get('agency_id') or (next(iter(agencies)) if len(agencies) == 1 else None)
            timezone = ZoneInfo(agencies[agency_id]['agency_timezone'])
            windows = windows_for_agency(agency_id, timezone)
            sequence = sorted(times.get(trip_id, []), key=lambda row: int(row['stop_sequence']))
            known_times = [seconds(row.get('departure_time')) for row in sequence if row.get('departure_time')]
            if len(sequence) < 2 or len({r['stop_sequence'] for r in sequence}) != len(sequence) or any(b < a for a, b in zip(known_times, known_times[1:])):
                continue
            contribution = contributor(trip_id, trip, sequence, timezone, windows)
            for row in sequence[:-1]:
                counts, unknown, _ = contribution(seconds(row.get('departure_time')))
                if unknown or any(counts.values()):
                    eligible.add(trip_id)
                    break

    paths = None
    if geometry:
        import importlib.util
        spec = importlib.util.spec_from_file_location("gtfs_shapes", Path(__file__).with_name("gtfs-shapes.py"))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        # Scan the whole bounded table. Only the shape IDs referenced by
        # retained rail trips can contribute points to the geometry index.
        paths = module.ShapePaths(_scan(z, "shapes.txt"), trips, times, stops,
                                  {**config, 'eligible_trip_ids': eligible, 'rail_route_types': {key: value['route_type'] for key, value in routes.items()}},
                                  max_rows=MAX_TABLE_ROWS)
    invalid_sequences, incomplete = 0, set()

    def station(stop_id):
        if stop_id not in stops:
            raise ValueError("Trip references an absent stop")
        # HSL uses a space in otherwise empty parent_station fields.
        parent = stops[stop_id].get("parent_station", "").strip()
        if parent and parent not in stops:
            raise ValueError("Stop references an absent parent station")
        return parent or stop_id

    # A national feed can contain millions of sparse segments, but each
    # key belongs to one canonical route. Finish that route's decisions
    # before emitting any of its segments, including the effect of a late
    # invalid or unresolved trip on earlier valid workings.
    @lru_cache(maxsize=2048)
    def profile_table(agency_id, directions, withheld, observations):
        # Final profile values are read-only. Only identical observations,
        # windows and required directions may reuse a completed table.
        seen = dict(observations)
        profiles = {}
        for profile, (start, end) in boundaries[agency_id].items():
            values = seen.get(profile, (0.0, 0.0, False, False, False))
            rates = [None if d not in directions or values[2+d] or withheld
                     else round(values[d] * 3600 / (end-start), 6) for d in (0, 1)]
            required = [rates[d] for d in directions]
            display = None if None in required else min(required)
            profiles[profile] = {"forward_tph": rates[0], "backward_tph": rates[1], "display_tph": display,
                                 "quality": "unknown" if display is None else "headway_estimate" if values[4] else "scheduled"}
        return profiles

    ambiguous_active = 0
    ordered = sorted(trips.items(), key=lambda item: (item[1]['route_id'], item[0]))
    stop_ids = set()

    def segments_for(path_index, withheld, selected=None):
        nonlocal invalid_sequences, ambiguous_active
        for route_id, members in groupby(ordered, key=lambda item: item[1]['route_id']):
            segments, inactive_segments = {}, {}
            for trip_id, trip in members:
                route = routes[route_id]
                agency_id = route.get("agency_id") or (next(iter(agencies)) if len(agencies) == 1 else None)
                if agency_id not in agencies:
                    raise ValueError("Ambiguous route agency")
                timezone = ZoneInfo(agencies[agency_id]["agency_timezone"])
                windows = windows_for_agency(agency_id, timezone)
                sequence = sorted(times.get(trip_id, []), key=lambda row: int(row["stop_sequence"]))
                if path_index and any(trip['service_id'] in ids for ids in active.values()):
                    key = path_index.pattern_key(trip, sequence)
                    ambiguous = trip_id in eligible and key in path_index.ambiguous_patterns
                    if path_index.patterns.get(key) is None or ambiguous:
                        withheld.add(route_id)
                        ambiguous_active += int(ambiguous)
                known_times=[seconds(row.get('departure_time')) for row in sequence if row.get('departure_time')]
                if len(sequence) < 2 or len({r["stop_sequence"] for r in sequence}) != len(sequence) or any(b<a for a,b in zip(known_times,known_times[1:])):
                    if selected is None:
                        invalid_sequences += 1
                    if any(trip['service_id'] in ids for ids in active.values()):
                        withheld.add(route_id)
                    continue
                contribution = contributor(trip_id, trip, sequence, timezone, windows)

                mapped = []
                if path_index:
                    mapped = path_index.segments(trip, sequence)
                else:
                    for upstream, downstream in zip(sequence, sequence[1:]):
                        a, b = station(upstream["stop_id"]), station(downstream["stop_id"])
                        if a != b:
                            stop_ids.update((a, b))
                            lo, hi = sorted((a, b))
                            mapped.append(((route_id, lo, hi), 0 if a == lo else 1, upstream, None))
                if selected is not None and route_id not in selected:
                    continue
                # Calendar variants may share track with a currently applicable trip.
                # Keep inactive-only branches auditable without contaminating current
                # counts, expiry or expected directions on shared segments.
                inactive = trip['_calendar_expired'] or trip['_calendar_future']
                target_segments = inactive_segments if inactive else segments
                preceding = None
                for key, direction, upstream, coordinates in mapped:
                    segment = target_segments.get(key)
                    if segment is None:
                        segment = target_segments[key] = {
                            "route_id": route_id, "agency_id": agency_id, "valid_until": trip['_calendar_until'],
                            "geometry": coordinates, "stops": list(key[1:]), "expected_directions": set(),
                            "observations": {}}
                    segment["expected_directions"].add(direction)
                    segment['valid_until']=min(segment['valid_until'],trip['_calendar_until'])
                    # Many contiguous shape edges share one departure. Update
                    # each traversal, including unknown and expired observations.
                    if preceding is not upstream:
                        preceding = upstream
                        counts, unknown, estimated = contribution(seconds(upstream.get("departure_time")))
                        updates = [(p, counts[p], inactive or p in unknown, p in estimated)
                                   for p in windows if counts[p] or inactive or p in unknown or p in estimated]
                    for profile, count, missing, estimate in updates:
                        observations = segment["observations"]
                        if profile not in observations:
                            observations[profile] = [0.0, 0.0, False, False, False]
                        values = observations[profile]
                        values[direction] += count
                        values[2+direction] |= missing
                        values[4] |= estimate

            segments.update({key: value for key, value in inactive_segments.items() if key not in segments})
            for key, segment in sorted(segments.items()):
                directions = tuple(sorted(segment["expected_directions"]))
                observations = tuple((name, tuple(values)) for name, values in segment["observations"].items())
                profiles = profile_table(segment["agency_id"], directions, route_id in withheld, observations)
                yield {"route_id": route_id, "agency_id": segment["agency_id"], "stops": segment["stops"],
                               "valid_until": segment['valid_until'],
                               "expected_directions": list(directions), "profiles": profiles,
                               **({"geometry": segment["geometry"]} if path_index else {})}

    def stop_catalogue():
        return [{"id": key, "name": stops[key]["stop_name"], "lat": float(stops[key]["stop_lat"]),
                 "lon": float(stops[key]["stop_lon"])} for key in sorted(stop_ids)]

    compact = config.get('compact_unmapped', False)
    primary = segments_for(paths, incomplete)
    extra = {}
    if not geometry and compact:
        # The worldwide worker can retry a timed-out graph pass as stop pairs.
        extra = collect_stop_pairs(primary, True)
        output = extra.pop('unmapped_segments', [])
    else:
        output = list(primary)
    if ambiguous_active:
        paths.rejected['ambiguous_shared_geometry'] = ambiguous_active
    digest = hashlib.sha256()
    with Path(path).open("rb") as file:
        while chunk := file.read(1_048_576):
            digest.update(chunk)
    source = {**config["source"], "sha256": digest.hexdigest(), "feed_info": feed[0] if feed else {},
              "service_date": date.isoformat(), "day_type": days[date.weekday()], "geometry": "supplied GTFS shapes / matched published railway graph" if geometry and getattr(paths, 'rail', None) else "supplied GTFS shapes" if geometry else "unmatched stop pairs",
              "count_anchor": "departure at the preceding served stop; no inferred pass times",
              "calendar_audit": {"routes_beyond_service_horizon": sorted(expired_routes), "trip_patterns_beyond_service_horizon": expired_patterns,
                                 "routes_before_service_start": sorted(future_routes), "trip_patterns_before_service_start": future_patterns},
              "feed_attributions": attributions,
              "geometry_audit": {"withheld_trips": dict(paths.rejected), "routes_with_incomplete_active_geometry": sorted(incomplete), "excluded_replacement_bus_trips": len(excluded), "invalid_rail_stop_sequences": invalid_sequences, "matched_railway_patterns": len(getattr(paths, 'rail_patterns', set()))} if geometry else {}}
    # Final service-day departures can continue beyond a declared feed end
    # date as well as a calendar end date. Both use the GTFS time anchor.
    source['valid_until']=max(route['valid_until'] for route in routes.values() if 'valid_until' in route)
    result = {"schema": 1, "source": source, "profiles": config["profiles"],
            "agencies": list(agencies.values()), "routes": [routes[key] for key in sorted(routes)],
            "stops": [] if geometry else stop_catalogue(), "segments": output, **extra}
    if evidence_module:
        result['matching_evidence'] = evidence_module.build_evidence(source, matching_identity, trips, times, stops, frequencies, active, agencies, seconds, identity_audit_reason)
    if geometry and getattr(paths, 'rail_patterns', {}):
        source['geometry_license'] = 'ODbL-1.0'
        source['geometry_attribution'] = '© OpenStreetMap contributors; matched against an already published branch/metro railway snapshot'
    if geometry and config.get('include_unmapped') and incomplete:
        # The stop-pair audit has no shape withholding. A missing shape
        # can still carry known timetable counts. Validate the same calls
        # and retain the full stop catalogue, even for other routes.
        del paths
        result.update(collect_stop_pairs(segments_for(None, set(), incomplete), compact))
        result['unmapped_stops'] = stop_catalogue()
    profile_table.cache_clear()
    z.close()
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--date", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--geometry", action="store_true", help="Map profiles along supplied rail shapes")
    parser.add_argument("--matching-evidence", action="store_true", help="Retain bounded identity evidence for offline matching review; does not apply profiles")
    args = parser.parse_args()
    result = compile_feed(args.zip, json.loads(args.config.read_text()), args.date, geometry=args.geometry, matching_evidence=args.matching_evidence)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Compiled {len(result['routes'])} rail routes and {len(result['segments'])} profiles for {args.date}; geometry: {result['source']['geometry']}.")


if __name__ == "__main__":
    main()
