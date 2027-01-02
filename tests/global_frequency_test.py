import csv
import gzip
import importlib.util
import io
import json
import socket
import struct
import sys
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

spec=importlib.util.spec_from_file_location('global_frequency',Path(__file__).parent.parent/'scripts/global-service-frequency.py')
pipeline=importlib.util.module_from_spec(spec);spec.loader.exec_module(pipeline)


# Separate fixture input context. No context is reconstructed from row fields.
PUBLICATION_CONTEXTS = {}

def input_context(records, pin='b'*40):
    pub = pipeline.registry.publication
    index = pub.build_index(pub.encoded(records), pipeline.registry.catalogue_sources(pin)[0])
    context = pub.Context(index)
    PUBLICATION_CONTEXTS[context.input_sha256] = context
    return context

def fixture_context(row):
    resolution = row.get('source_resolution')
    evidence = resolution.get('publication_evidence') if isinstance(resolution, dict) else None
    key = evidence.get('input_sha256') if isinstance(evidence, dict) else None
    return PUBLICATION_CONTEXTS.get(key)

def fixture_build_catalogue(licences, definitions, mobility, pin=None, index=None, metadata=None):
    context = input_context(licences, pin) if pin and len(pin) == 40 else None
    return pipeline.registry.build_catalogue(licences, definitions, mobility, pin, index, metadata, context)

def fixture_discover(rows, rules):
    contexts = [fixture_context(row) for row in rows if fixture_context(row) is not None]
    return pipeline.discover(rows, rules, contexts[0] if contexts else None)

def fixture_candidates(entry):
    return pipeline.source_candidates(entry, fixture_context(entry.get('catalogue') or {}))

def alias_owner_literal_fixture(literal):
    url = 'https://public.test/feed.zip'
    index = {'state': 'available', 'by_id': {'static': [{'feed': {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': url}},
        'url': 'https://github.test/pin/data.json', 'pointer': '/feeds/0', 'blob_sha': 'a'*40}]}}
    definition = ('xx', {'name': 'reference', 'type': 'transitland-atlas', 'transitland-atlas-id': 'static', 'skip': True}, 'https://github.test/pin/xx.json')
    mobility = [{'id': 'owner', 'data_type': 'gtfs', 'urls.direct_download': url, 'urls.authentication_type': '0'}]
    rows = fixture_build_catalogue([], [definition], mobility, 'b'*40, index)[0]
    owner = next(row for row in rows if row.get('delivery') == 'direct')
    for item in owner['lineage']:
        if item['catalogue'] == 'mobility-database': item['authentication_type'] = json.loads(literal)
    return rows

def add_published_lineage(row, source):
    row['catalogue_url'] = pipeline.registry.catalogue_sources('b'*40)[0]
    row.setdefault('lineage', []).append({'catalogue': 'transitous-licence', 'id': row['filename'],
        'url': row['catalogue_url'], 'source': source})
    context = input_context([{'filename': row['filename'], 'source': source}])
    row['source_resolution']['publication_evidence'] = context.evidence(row['filename'])
    return context


class GlobalFrequency(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        self.fixture_ports = set()
        def fixture_addresses(host, port):
            # Only this test instance's registered servers can use real sockets.
            # Catalogue values cannot enable fixture access in production.
            if host != '127.0.0.1' or port not in self.fixture_ports:
                raise AssertionError('Unexpected network destination in offline fixture')
            return [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, (host, port))]
        self.enterContext(patch.object(pipeline, 'resolve_public_addresses', side_effect=fixture_addresses))

    def test_reference_alias_non_timetable_and_unknown_do_not_duplicate_acquisition(self):
        url, held = self.server(self.archive(), ranges=False)
        registry = pipeline.registry
        index = {'state': 'available', 'by_id': {
            'static': [{'feed': {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': url}},
                        'url': 'https://github.test/pinned/static.json', 'pointer': '/feeds/0', 'blob_sha': 'a'*40}],
            'gbfs': [{'feed': {'id': 'gbfs', 'spec': 'gbfs', 'urls': {'gbfs_auto_discovery': 'https://never-query.test/gbfs'}},
                      'url': 'https://github.test/pinned/gbfs.json', 'pointer': '/feeds/0', 'blob_sha': 'b'*40}]}}
        definitions = [('xx', {'name': name, 'type': 'transitland-atlas', 'transitland-atlas-id': ident, 'skip': True},
                        'https://github.test/pinned/xx.json') for name, ident in [('reference', 'static'), ('bikes', 'gbfs'), ('unknown', 'missing')]]
        rows, _ = registry.build_catalogue([], definitions, [{'id': 'owner', 'data_type': 'gtfs', 'location.country_code': 'CN', 'urls.direct_download': url}], 'c'*40, index)
        entries = fixture_discover(rows, {})
        standalone_rows = registry.build_catalogue([], definitions[:1], [], 'c'*40, index)[0]
        standalone = fixture_discover(standalone_rows, {})[0]
        standalone['processed_url'] = 'https://never-query.test/invented.gtfs.zip'
        self.assertEqual(fixture_candidates(standalone), [url], 'a stale processed URL cannot bypass explicit absent-file evidence')
        self.assertEqual({e['id']: e['status'] for e in entries}, {'mdb_owner': 'pending', 'xx_reference': 'source_alias', 'xx_bikes': 'non_timetable', 'xx_unknown': 'retry_pending'})
        for entry in entries:
            if entry['status'] == 'pending': continue
            self.assertEqual(fixture_candidates(entry), [])
            self.assertEqual(entry['processed_url'], '')
            with patch.object(pipeline, 'get', side_effect=AssertionError('No request permitted')):
                with self.assertRaisesRegex(ValueError, 'not acquisition eligible'):
                    pipeline.compile_entry(entry, self.root/'cache', self.root/'out', '2026-10-05', None, 1_000_000, pipeline.PROFILES)
        source = self.root/'catalogue.json'; source.write_text(json.dumps(rows))
        calls = []
        def compile_fixture(entry, cache, output, date, graph, max_bytes, profiles, *args):
            calls.append(entry['id'])
            return pipeline.compile_entry(entry, cache, output, date, graph, max_bytes, profiles)
        with patch.object(pipeline, 'compile_entry_isolated', side_effect=compile_fixture):
            for shard in range(2):
                argv = ['global-service-frequency.py', '--catalogue', str(source), '--cache', str(self.root/'cache'),
                        '--output', str(self.root/'out'), '--date', '2026-10-05', '--shards', '2', '--shard', str(shard)]
                with patch.object(sys, 'argv', argv), patch('sys.stdout', new_callable=io.StringIO): pipeline.main()
        self.assertEqual(calls, ['mdb_owner'])
        self.assertTrue(held['requests'])
        outputs = list((self.root/'out'/'feeds').glob('*.json.gz'))
        self.assertEqual([p.name for p in outputs], ['mdb_owner.json.gz'])
        all_entries = [e for i in range(2) for e in json.loads((self.root/'out'/f'inventory-{i}.json').read_text())['entries']]
        self.assertEqual(len(all_entries), 4)
        self.assertEqual(next(e for e in all_entries if e['id'] == 'xx_reference')['status'], 'source_alias')
        import os, subprocess
        # Merge real cross-shard outcomes; this acquisition fixture intentionally
        # supplies no OSM graph, so it makes no map-geometry coverage claim.
        program = "import{mergeInventories}from'./scripts/assemble-global-frequency.mjs';import{readFileSync}from'node:fs';const root=process.argv[1];console.log(JSON.stringify(mergeInventories([0,1].map(i=>JSON.parse(readFileSync(root+'/inventory-'+i+'.json','utf8')))).counts))"
        assembly = subprocess.run([os.environ.get('ATLAS_TEST_NODE', 'node'), '--input-type=module', '-e', program, str(self.root/'out')], cwd=pipeline.ROOT, capture_output=True, text=True)
        self.assertEqual(assembly.returncode, 0, assembly.stdout+assembly.stderr)
        self.assertEqual(json.loads(assembly.stdout), {'compiled': 1, 'non_timetable': 1, 'source_alias': 1, 'retry_pending': 1})

    def test_malformed_resolution_and_alias_targets_fail_closed(self):
        base = {'filename': 'x.gtfs.zip', 'source': 'https://operator.test/feed', 'delivery': 'direct', 'lineage': [{'catalogue': 'mobility-database', 'id': 'known', 'source': 'https://operator.test/feed', 'url': pipeline.registry.MOBILITY_CSV, 'status': '', 'authentication_type': ''}]}
        for value in [[], 'schedule', {'schema': 2}, {'schema': 1, 'state': 'schedule', 'specs': ['gbfs'], 'declarations': []}, {'schema': 1, 'state': 'non_timetable_format', 'specs': ['gtfs'], 'declarations': []},
                      {'schema': 1, 'state': 'schedule', 'specs': ['gtfs'], 'declarations': [], 'processed_filename': '../escape.zip'}]:
            with self.subTest(value=value):
                entry = fixture_discover([{**base, 'source_resolution': value}], {})[0]
                self.assertEqual(entry['reason_code'], 'unresolved_source_reference')
                self.assertEqual(fixture_candidates(entry), [])
        state = {'schema': 1, 'state': 'schedule', 'specs': ['gtfs'], 'declarations': [],
                 'processed_filename': None, 'acquisition_alias_of': 'missing', 'alias_source_sha256': 'a'*64}
        entry = fixture_discover([{**base, 'source_resolution': state}], {})[0]
        self.assertEqual(entry['reason_code'], 'ambiguous_source_reference')
        self.assertEqual(fixture_candidates(entry), [])

    def test_reference_alias_requires_compatible_owner_policy_and_full_candidate_set(self):
        url = 'https://public.test/feed.zip'
        index = {'state': 'available', 'by_id': {'static': [{'feed': {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': url}},
            'url': 'https://github.test/pin/data.json', 'pointer': '/feeds/0', 'blob_sha': 'a'*40}]}}
        definition = ('xx', {'name': 'reference', 'type': 'transitland-atlas', 'transitland-atlas-id': 'static', 'skip': True}, 'https://github.test/pin/xx.json')
        rows = fixture_build_catalogue([], [definition], [{'id': 'owner', 'data_type': 'gtfs', 'urls.direct_download': url, 'location.country_code': 'CN'}], 'b'*40, index)[0]
        entries = {e['id']: e for e in fixture_discover(rows, {})}
        self.assertEqual(entries['mdb_owner']['status'], 'pending')
        self.assertEqual(fixture_candidates(entries['mdb_owner']), [url])
        self.assertEqual(entries['xx_reference']['status'], 'source_alias')
        self.assertEqual(fixture_candidates(entries['xx_reference']), [])
        # An actually incompatible owner still cannot lend authority to an alias.
        owner = next(row for row in rows if row.get('delivery') == 'direct')
        for record in owner['lineage']:
            if record['catalogue'] == 'mobility-database':
                record['authentication_type'] = '1'
        entries = {e['id']: e for e in fixture_discover(rows, {})}
        self.assertEqual(entries['xx_reference']['reason_code'], 'ambiguous_source_reference')
        self.assertIn('incompatible acquisition policy', entries['xx_reference']['reason'])
        self.assertEqual(fixture_candidates(entries['xx_reference']), [])
        ordinary = ('xx', {'name': 'reference', 'type': 'http', 'url': 'https://independent.test/rail.zip'}, 'https://github.test/pin/xx.json')
        rows = fixture_build_catalogue([], [ordinary, definition], [{'id': 'owner', 'data_type': 'gtfs', 'urls.direct_download': url}], 'b'*40, index)[0]
        entry = next(e for e in fixture_discover(rows, {}) if e['id'] == 'xx_reference')
        self.assertEqual(entry['status'], 'pending')
        self.assertIn('https://independent.test/rail.zip', fixture_candidates(entry))
        self.assertEqual(entry['processed_url'], pipeline.PROCESSED+'xx_reference.gtfs.zip')
        self.assertIsNone(entry['catalogue']['source_resolution']['acquisition_alias_of'])

    def test_reference_override_does_not_erase_inherited_authorization(self):
        url = 'https://private.test/feed.zip'
        index = {'state': 'available', 'by_id': {'static': [{'feed': {'id': 'static', 'spec': 'gtfs',
            'authorization': {'type': 'header', 'param_name': 'Authorization'}, 'urls': {'static_current': url}},
            'url': 'https://github.test/pin/data.json', 'pointer': '/feeds/0', 'blob_sha': 'a'*40}]}}
        definition = ('xx', {'name': 'reference', 'type': 'transitland-atlas', 'transitland-atlas-id': 'static',
            'url-override': 'https://override.test/feed.zip'}, 'https://github.test/pin/xx.json')
        rows = fixture_build_catalogue([], [definition], [], 'b'*40, index)[0]
        entry = fixture_discover(rows, {})[0]
        self.assertEqual(entry['reason_code'], 'unresolved_source_reference')
        self.assertEqual(fixture_candidates(entry), [])
        self.assertEqual(rows[0]['source_resolution']['declarations'][0]['resolution']['state'], 'authorization_required')
        rows = fixture_build_catalogue([{'filename': 'xx_reference.gtfs.zip', 'source': url}], [definition], [], 'b'*40, index)[0]
        entry = fixture_discover(rows, {})[0]
        self.assertEqual(fixture_candidates(entry), [pipeline.PROCESSED+'xx_reference.gtfs.zip'])

    def test_authenticated_mobility_reference_requires_distinct_public_static_evidence(self):
        private = 'https://private.test/feed.zip'; public = 'https://public.test/rail.zip'
        definition = ('xx', {'name': 'rail', 'type': 'mobility-database', 'mdb-id': 'private'}, 'https://github.test/pin/xx.json')
        mobility = [{'id': 'private', 'data_type': 'gtfs', 'urls.direct_download': private, 'urls.authentication_type': '1'}]
        rows = fixture_build_catalogue([], [definition], mobility, 'b'*40)[0]
        entry = fixture_discover(rows, {})[0]
        self.assertEqual(entry['reason_code'], 'unresolved_source_reference')
        self.assertEqual(fixture_candidates(entry), [])
        for source in [public, private]:
            ordinary = ('xx', {'name': 'rail', 'type': 'http', 'url': source}, 'https://github.test/pin/xx.json')
            rows = fixture_build_catalogue([], [definition, ordinary], mobility, 'b'*40)[0]
            entry = fixture_discover(rows, {})[0]
            self.assertNotIn(private, fixture_candidates(entry))
            self.assertEqual(entry['status'], 'pending' if source == public else 'retry_pending')
            if source == public:
                self.assertIn(public, fixture_candidates(entry))
        rows = fixture_build_catalogue([{'filename': 'xx_rail.gtfs.zip', 'source': private}], [definition], mobility, 'b'*40)[0]
        entry = fixture_discover(rows, {})[0]
        self.assertEqual(fixture_candidates(entry), [pipeline.PROCESSED+'xx_rail.gtfs.zip'])

    def test_multiple_static_reference_identities_in_malformed_schema_fail_closed(self):
        import copy, hashlib
        url = 'https://public.test/rail.zip'
        index = {'state': 'available', 'by_id': {'static': [{'feed': {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': url}},
            'url': 'https://github.test/pin/data.json', 'pointer': '/feeds/0', 'blob_sha': 'a'*40}]}}
        definition = ('xx', {'name': 'rail', 'type': 'transitland-atlas', 'transitland-atlas-id': 'static'}, 'https://github.test/pin/xx.json')
        row = fixture_build_catalogue([], [definition], [], 'b'*40, index)[0][0]
        other = copy.deepcopy(row['source_resolution']['declarations'][0]); other['id'] = 'b'*64; other['reference_id'] = 'other'
        other['resolution']['endpoints'][0].update(url='https://other.test/rail.zip', url_sha256=hashlib.sha256(b'https://other.test/rail.zip').hexdigest())
        row['source_resolution']['declarations'].append(other)
        entry = fixture_discover([row], {})[0]
        self.assertEqual(entry['reason_code'], 'unresolved_source_reference')
        self.assertEqual(fixture_candidates(entry), [])

    def test_reference_access_and_companion_matrix(self):
        static_url = 'https://public.test/rail.zip'; override = 'https://override.test/rail.zip'
        for required in [False, True]:
            for options in [{}, {'url-override': override}, {'url-override': override, 'api-key': 'fixture-secret'},
                            {'url-override': 'https://fixture-user:fixture-password@override.test/rail.zip'}]:
                with self.subTest(required=required, option_names=list(options)):
                    feed = {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': static_url}}
                    if required:
                        feed['authorization'] = {'type': 'header', 'param_name': 'Authorization'}
                    index = {'state': 'available', 'by_id': {'static': [{'feed': feed,
                        'url': 'https://github.test/pin/data.json', 'pointer': '/feeds/0', 'blob_sha': 'a'*40}]}}
                    definition = ('xx', {'name': 'rail', 'type': 'transitland-atlas', 'transitland-atlas-id': 'static', **options}, 'https://github.test/pin/xx.json')
                    row = fixture_build_catalogue([], [definition], [], 'b'*40, index)[0][0]
                    entry = fixture_discover([row], {})[0]
                    credentialed = required or 'api-key' in options or 'fixture-password' in options.get('url-override', '')
                    self.assertEqual(entry['status'], 'retry_pending' if credentialed else 'pending')
                    self.assertEqual(bool(fixture_candidates(entry)), not credentialed)
                    for secret in ['fixture-user', 'fixture-password', 'fixture-secret']:
                        self.assertNotIn(secret, json.dumps(row))
        for auth in ['', '0', 'none', '1', '2']:
            definition = ('xx', {'name': 'rail', 'type': 'mobility-database', 'mdb-id': 'known'}, 'https://github.test/pin/xx.json')
            rows = fixture_build_catalogue([], [definition], [{'id': 'known', 'data_type': 'gtfs', 'urls.direct_download': static_url, 'urls.authentication_type': auth}], 'b'*40)[0]
            entry = fixture_discover(rows, {})[0]
            self.assertEqual(entry['status'], 'pending' if auth in ('', '0', 'none') else 'retry_pending')
        for first in ['static', 'rt']:
            feeds = {'static': {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': static_url}},
                     'rt': {'id': 'rt', 'spec': 'gtfs-rt', 'authorization': {'type': 'header', 'param_name': 'Authorization'},
                            'urls': {'realtime_trip_updates': 'https://private.test/rt'}}}
            index = {'state': 'available', 'by_id': {key: [{'feed': feed, 'url': 'https://github.test/pin/data.json',
                'pointer': '/feeds/'+str(i), 'blob_sha': 'a'*40}] for i, (key, feed) in enumerate(feeds.items())}}
            definitions = [('xx', {'name': 'rail', 'type': 'transitland-atlas', 'transitland-atlas-id': key}, 'https://github.test/pin/xx.json')
                for key in [first, 'rt' if first == 'static' else 'static']]
            entry = fixture_discover(fixture_build_catalogue([], definitions, [], 'b'*40, index)[0], {})[0]
            self.assertEqual(entry['status'], 'pending')
            self.assertIn(static_url, fixture_candidates(entry))
            self.assertNotIn('https://private.test/rt', fixture_candidates(entry))

    def test_static_identity_option_and_selection_matrix(self):
        import copy, hashlib
        url = 'https://public.test/rail.zip'
        index = {'state': 'available', 'by_id': {'static': [{'feed': {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': url}},
            'url': 'https://github.test/pin/data.json', 'pointer': '/feeds/0', 'blob_sha': 'a'*40}]}}
        definition = ('xx', {'name': 'rail', 'type': 'transitland-atlas', 'transitland-atlas-id': 'static'}, 'https://github.test/pin/xx.json')
        baseline = fixture_build_catalogue([], [definition], [], 'b'*40, index)[0][0]
        for case in ['identical_occurrence', 'different_id_same_url', 'different_options', 'different_url',
                     'missing_selection', 'unknown_selection', 'malformed_selection']:
            for independently_published in [False, True]:
                with self.subTest(case=case, independently_published=independently_published):
                    row = copy.deepcopy(baseline)
                    if independently_published:
                        add_published_lineage(row, url)
                    resolution = row['source_resolution']; other = copy.deepcopy(resolution['declarations'][0])
                    if case == 'different_id_same_url': other['id'] = 'b'*64
                    if case == 'different_options': other['definition']['sha256'] = 'b'*64
                    if case == 'different_url': other['resolution']['endpoints'][0].update(url='https://different.test/rail.zip', url_sha256=hashlib.sha256(b'https://different.test/rail.zip').hexdigest())
                    if case == 'missing_selection': resolution['selected_static_declaration'] = None
                    elif case == 'unknown_selection': resolution['selected_static_declaration'] = 'missing'
                    elif case == 'malformed_selection': resolution['selected_static_declaration'] = []
                    else: resolution['declarations'].append(other)
                    entry = fixture_discover([row], {})[0]
                    valid = case == 'identical_occurrence' or case == 'missing_selection' and independently_published
                    self.assertEqual(entry['status'], 'pending' if valid else 'retry_pending')
                    self.assertEqual(bool(fixture_candidates(entry)), valid)

    def test_ordinary_access_options_do_not_hide_static_format_or_publish_secrets(self):
        ordinary = ('xx', {'name': 'rail', 'type': 'http', 'url': 'https://private.test/static',
            'http-options': {'headers': {'Ocp-Apim-Subscription-Key': 'fixture-secret'}}}, 'https://github.test/pin/xx.json')
        rt = ('xx', {'name': 'rail', 'type': 'transitland-atlas', 'transitland-atlas-id': 'rt'}, 'https://github.test/pin/xx.json')
        index = {'state': 'available', 'by_id': {'rt': [{'feed': {'id': 'rt', 'spec': 'gtfs-rt',
            'authorization': {'type': 'header', 'param_name': 'Authorization'}, 'urls': {'realtime_trip_updates': 'https://private.test/rt'}},
            'url': 'https://github.test/pin/data.json', 'pointer': '/feeds/0', 'blob_sha': 'a'*40}]}}
        row = fixture_build_catalogue([], [ordinary, rt], [], 'b'*40, index)[0][0]
        entry = fixture_discover([row], {})[0]
        self.assertEqual(entry['reason_code'], 'unresolved_source_reference')
        self.assertEqual(row['source_resolution']['specs'], ['gtfs', 'gtfs-rt'])
        self.assertEqual(fixture_candidates(entry), [])
        self.assertNotIn('fixture-secret', json.dumps(row))
        self.assertEqual(row['source_resolution']['ordinary_static_declarations'][0]['access_state'], 'review_required')

    def test_complete_reference_schema_consistency_before_selection(self):
        import copy
        url = 'https://public.test/rail.zip'
        index = {'state': 'available', 'by_id': {'static': [{'feed': {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': url}},
            'url': 'https://github.test/pin/data.json', 'pointer': '/feeds/0', 'blob_sha': 'a'*40}]}}
        definition = ('xx', {'name': 'rail', 'type': 'transitland-atlas', 'transitland-atlas-id': 'static'}, 'https://github.test/pin/xx.json')
        baseline = fixture_build_catalogue([], [definition], [], 'b'*40, index)[0][0]
        for case in ['duplicate_stale_hash', 'duplicate_role_stale_hash', 'contradictory_authorization', 'unknown_non_companion', 'conflicting_non_companion', 'conflicting_rt_companion', 'null_lineage', 'missing_lineage']:
            for published in [False, True]:
                with self.subTest(case=case, published=published):
                    row = copy.deepcopy(baseline); resolution = row['source_resolution']; declaration = resolution['declarations'][0]
                    if published:
                        add_published_lineage(row, url)
                    if case == 'duplicate_stale_hash':
                        other = copy.deepcopy(declaration); other['resolution']['endpoints'][0]['url'] = 'https://different.test/rail.zip'
                        resolution['declarations'].append(other)
                    elif case == 'duplicate_role_stale_hash':
                        other = copy.deepcopy(declaration['resolution']['endpoints'][0]); other['url'] = 'https://different.test/rail.zip'
                        declaration['resolution']['endpoints'].append(other)
                    elif case == 'contradictory_authorization':
                        declaration['resolution']['state'] = 'authorization_required'; resolution['selected_static_declaration'] = None
                    elif case in ('unknown_non_companion', 'conflicting_non_companion', 'conflicting_rt_companion'):
                        other = copy.deepcopy(declaration); other['id'] = 'b'*64; other['reference_id'] = 'missing'
                        other['resolution'] = {'state': 'missing_reference' if case == 'unknown_non_companion' else 'conflicting_reference',
                            'specs': ['gtfs-rt'] if case == 'conflicting_rt_companion' else [], 'endpoints': []}
                        resolution['declarations'].append(other)
                    elif case == 'null_lineage': row['lineage'] = None
                    elif case == 'missing_lineage': row.pop('lineage')
                    entry = fixture_discover([row], {})[0]
                    valid = case in ('missing_lineage', 'conflicting_rt_companion') or case == 'unknown_non_companion' and published
                    self.assertEqual(entry['status'], 'pending' if valid else 'retry_pending')
                    self.assertEqual(bool(fixture_candidates(entry)), valid)

    def test_alias_rejects_authenticated_owner_without_changing_owner(self):
        import copy
        url = 'https://public.test/feed.zip'
        index = {'state': 'available', 'by_id': {'static': [{'feed': {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': url}},
            'url': 'https://github.test/pin/data.json', 'pointer': '/feeds/0', 'blob_sha': 'a'*40}]}}
        definition = ('xx', {'name': 'reference', 'type': 'transitland-atlas', 'transitland-atlas-id': 'static', 'skip': True}, 'https://github.test/pin/xx.json')
        for auth in ['0', '1', '2']:
            mobility = [{'id': 'owner', 'data_type': 'gtfs', 'urls.direct_download': url, 'urls.authentication_type': auth}]
            standalone = fixture_build_catalogue([], [], mobility, 'b'*40, index)[0][0]
            owner_before = fixture_discover([copy.deepcopy(standalone)], {})[0]
            rows = fixture_build_catalogue([], [definition], mobility, 'b'*40, index)[0]
            entries = {e['id']: e for e in fixture_discover(rows, {})}
            self.assertEqual(entries['mdb_owner'], owner_before)
            self.assertEqual(entries['mdb_owner']['catalogue'], standalone)
            self.assertEqual(entries['xx_reference']['status'], 'source_alias' if auth == '0' else 'retry_pending')
            self.assertEqual(fixture_candidates(entries['xx_reference']), [])

    def test_alias_owner_literal_numbers_match_discovery_without_owner_mutation(self):
        import copy
        literals = ['0', '0.0', '0e0', '-0.0', '1e-400', 'null', '"0"', '"none"',
                    '0.5', '-0.5', '1', '1e309', '-1e309', 'false', 'true', '[]', '["0"]', '{}']
        for position, literal in enumerate(literals):
            with self.subTest(literal=literal):
                rows = alias_owner_literal_fixture(literal)
                copies = [rows]
                if literal in ('1e309','-1e309','[]','["0"]','{}'):
                    with self.assertRaisesRegex(ValueError, 'invalid_publication_lineage_authority'):
                        pipeline.published_metadata(rows)
                else:
                    copies.append(pipeline.published_metadata(rows))
                for current in copies:
                    owner = next(row for row in current if row.get('delivery') == 'direct')
                    before = copy.deepcopy(owner)
                    standalone = fixture_discover([copy.deepcopy(owner)], {})[0]
                    entries = {e['id']: e for e in fixture_discover(current, {})}
                    self.assertEqual(entries['mdb_owner'], standalone)
                    self.assertEqual(owner, before)
                    self.assertEqual(entries['xx_reference']['status'], 'source_alias' if position < 8 else 'retry_pending')
                    self.assertEqual(fixture_candidates(entries['mdb_owner']), fixture_candidates(standalone))
        # The equivalence is confined to owner compatibility, not static proof.
        self.assertFalse(pipeline.registry.references.public_authentication(0.0))

    def test_missing_skip_and_unproven_original_do_not_borrow_published_proof(self):
        import copy
        url = 'https://public.test/rail.zip'
        index = {'state': 'available', 'by_id': {'static': [{'feed': {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': url}},
            'url': 'https://github.test/pin/data.json', 'pointer': '/feeds/0', 'blob_sha': 'a'*40}]}}
        definition = ('xx', {'name': 'rail', 'type': 'transitland-atlas', 'transitland-atlas-id': 'static'}, 'https://github.test/pin/xx.json')
        baseline = fixture_build_catalogue([], [definition], [], 'b'*40, index)[0][0]
        processed = pipeline.PROCESSED+'xx_rail.gtfs.zip'
        for published in [False, True]:
            row = copy.deepcopy(baseline); row['source_resolution']['declarations'][0].pop('upstream_skip')
            if published: add_published_lineage(row, url)
            entry = fixture_discover([row], {})[0]
            self.assertEqual(fixture_candidates(entry), [processed, url] if published else [])
            row['source_resolution']['processed_filename'] = None
            entry = fixture_discover([row], {})[0]
            self.assertEqual(fixture_candidates(entry), [url], 'missing processing eligibility does not erase the proven public original')
        row = copy.deepcopy(baseline); row['source_resolution']['selected_static_declaration'] = None
        add_published_lineage(row, url)
        row['source'] = 'https://unproven.test/unverified.zip'
        entry = fixture_discover([row], {})[0]
        self.assertEqual(entry['status'], 'pending')
        self.assertEqual(fixture_candidates(entry), [processed, url])
        # A stale asserted hash cannot make the unproven URL an original-source proof.
        row['lineage'][-1]['source_sha256'] = __import__('hashlib').sha256(row['source'].encode()).hexdigest()
        self.assertEqual(fixture_candidates(fixture_discover([row], {})[0]), [processed, url])

    def test_publication_lineage_requires_complete_row_bound_identity(self):
        import copy
        row = {'filename': 'xx_proven.gtfs.zip', 'source': '', 'delivery': 'transitous', 'lineage': [],
            'source_resolution': {'schema': 1, 'state': 'schedule', 'specs': ['gtfs'], 'declarations': [],
                                  'processed_filename': 'xx_proven.gtfs.zip'}}
        add_published_lineage(row, '')
        processed = pipeline.PROCESSED + row['filename']
        self.assertEqual(fixture_candidates(fixture_discover([row], {})[0]), [processed])
        changes = [(field, None, True) for field in ['catalogue', 'id', 'url', 'source']]
        changes += [('id', 'different.gtfs.zip', False), ('source', 17, False), ('source', 'http://bad host/feed', False)]
        changes += [('url', value, False) for value in [row['catalogue_url']+'?fake=1', row['catalogue_url']+'#fake',
            row['catalogue_url'].replace('github.com/', 'github.com.example/'), row['catalogue_url'].replace('github.com/', 'github.com:443/'),
            row['catalogue_url'].replace('github.com/', 'userinfo@github.com/'), 'https://github.com/public-transport/transitous/blob/main/wrong.json']]
        for field, value, remove in changes:
            with self.subTest(field=field, value=value):
                bad = copy.deepcopy(row)
                if remove: bad['lineage'][0].pop(field)
                else: bad['lineage'][0][field] = value
                entry = fixture_discover([bad], {})[0]
                self.assertEqual(entry['reason_code'], 'unresolved_source_reference')
                self.assertEqual(fixture_candidates(entry), [])
        wrong = copy.deepcopy(row); wrong['catalogue_url'] += '?wrong=1'
        self.assertEqual(fixture_candidates(fixture_discover([wrong], {})[0]), [])
        public = copy.deepcopy(row); public['source'] = 'https://unproven.test/feed'
        public['lineage'] = []; add_published_lineage(public, 'https://public.test/proven')
        self.assertEqual(fixture_candidates(fixture_discover([public], {})[0]), [processed, 'https://public.test/proven'])
        mobility = copy.deepcopy(row); mobility['source_resolution']['processed_filename'] = None
        mobility['source'] = 'https://public.test/mobility'
        mobility['lineage'] = [{'catalogue':'mobility-database','id':'known','url':pipeline.registry.MOBILITY_CSV,
            'source':mobility['source'],'status':'','authentication_type':'0'}]
        self.assertEqual(fixture_candidates(fixture_discover([mobility], {})[0]), [mobility['source']])
        for field in mobility['lineage'][0]:
            bad = copy.deepcopy(mobility); bad['lineage'][0].pop(field)
            self.assertEqual(fixture_candidates(fixture_discover([bad], {})[0]), [])

    def test_reference_lineage_projection_holds_without_changing_legacy_rows(self):
        import copy
        baseline = self.projection_fixture()
        add_published_lineage(baseline, 'https://public.test/static')
        for nested in [False, True]:
            row = copy.deepcopy(baseline)
            if nested: row['lineage'][-1]['source'] = {'authorization': {'value': 'synthetic-lineage-marker'}}
            else: row['lineage'][-1]['authorization'] = {'value': 'synthetic-lineage-marker'}
            prepared = pipeline.registry.prepare_catalogue_row(row)
            self.assertNotIn('synthetic-lineage-marker', json.dumps(prepared))
            self.assertEqual(prepared['source_resolution']['state'], 'unresolved')
            self.assertEqual(pipeline.registry.prepare_catalogue_row(prepared), prepared)
            self.assertEqual(fixture_candidates(fixture_discover([row], {})[0]), [])
            for status in ['pending','retry_pending','excluded','non_timetable','compiled','source_alias']:
                published = pipeline.published_metadata({'status':status,'catalogue':row,'source':{'catalogue_attribution':row}})
                self.assertNotIn('synthetic-lineage-marker', json.dumps(published))
                self.assertEqual(pipeline.published_metadata(published), published)
        legacy = copy.deepcopy(baseline); legacy.pop('source_resolution')
        legacy['lineage'][-1]['unrelated_fixture_field'] = 'ordinary-fixture'
        self.assertEqual(pipeline.registry.references.project_row(legacy), legacy)

    def projection_fixture(self):
        ordinary = ('xx', {'name': 'rail', 'type': 'http', 'url': 'https://public.test/static'}, 'https://github.test/pin/xx.json')
        rt = ('xx', {'name': 'rail', 'type': 'transitland-atlas', 'transitland-atlas-id': 'rt'}, 'https://github.test/pin/xx.json')
        index = {'state': 'available', 'by_id': {'rt': [{'feed': {'id': 'rt', 'spec': 'gtfs-rt',
            'authorization': {'type': 'header', 'param_name': 'Authorization', 'info_url': 'https://provider.test/docs'},
            'urls': {'realtime_trip_updates': 'https://private.test/rt'}},
            'url': 'https://github.test/pin/data.json', 'pointer': '/feeds/0', 'blob_sha': 'a'*40}]}}
        return fixture_build_catalogue([], [ordinary, rt], [], 'b'*40, index)[0][0]

    def test_complete_ordinary_schema_before_public_proof(self):
        import copy
        baseline = self.projection_fixture()
        mutations = [(field, None, True) for field in ['type', 'spec', 'url', 'url_sha256', 'access_state', 'upstream_skip', 'definition']]
        mutations += [('definition', {key: value for key, value in baseline['source_resolution']['ordinary_static_declarations'][0]['definition'].items() if key != missing}, False) for missing in ['url', 'pointer', 'sha256']]
        mutations += [('definition', [], False), ('definition', {'url': 17, 'pointer': {}, 'sha256': None}, False),
                      ('url_sha256', 'invalid', False), ('upstream_skip', 'not-a-bool', False), ('type', [], False)]
        for field, value, remove in mutations:
            with self.subTest(field=field, remove=remove):
                row = copy.deepcopy(baseline); ordinary = row['source_resolution']['ordinary_static_declarations'][0]
                if remove: ordinary.pop(field)
                else: ordinary[field] = value
                row['source_resolution']['processed_filename'] = None
                entry = fixture_discover([row], {})[0]
                self.assertEqual(entry['reason_code'], 'unresolved_source_reference')
                self.assertEqual(fixture_candidates(entry), [])
        self.assertEqual(fixture_candidates(fixture_discover([baseline], {})[0]),
            [pipeline.PROCESSED+'xx_rail.gtfs.zip', 'https://public.test/static'])

    def test_unprojected_reference_payloads_never_enter_staged_or_published_metadata(self):
        import copy
        marker = 'synthetic-reference-projection-marker'
        paths = [('declarations', 0, 'resolution', 'endpoints', 0, 'authorization', 'value'),
                 ('declarations', 0, 'resolution', 'endpoints', 0, 'authorization', 'headers'),
                 ('declarations', 0, 'api-key'), ('declarations', 0, 'definition', 'headers'),
                 ('credentials',), ('ordinary_static_declarations', 0, 'authorization')]
        baseline = self.projection_fixture()
        for path in paths:
            with self.subTest(path=path):
                row = copy.deepcopy(baseline); target = row['source_resolution']
                for key in path[:-1]: target = target[key]
                target[path[-1]] = {'synthetic_marker': marker}
                entry = fixture_discover([row], {})[0]
                self.assertEqual(entry['reason_code'], 'unresolved_source_reference')
                self.assertNotIn(marker, json.dumps(entry), 'staging must not retain unsupported values even when held')
                for status in ['pending', 'retry_pending', 'excluded', 'non_timetable', 'compiled']:
                    published = pipeline.published_metadata({'status': status, 'catalogue': row})
                    self.assertNotIn(marker, json.dumps(published))
                    self.assertEqual(published['catalogue']['source_resolution']['reason'], 'invalid_reference_metadata')
                    self.assertEqual(pipeline.published_metadata(published), published)
        for metadata in [None, [], {**baseline['source_resolution'], 'declarations': baseline['source_resolution']['declarations'] * 65},
                         {**baseline['source_resolution'], 'reason': '😀' * 80}]:
            projected = pipeline.registry.references.project_metadata(metadata)
            self.assertEqual(projected['state'], 'unresolved')
            self.assertTrue(pipeline.registry.references.metadata_shape_valid(projected))
            self.assertEqual(pipeline.registry.references.project_metadata(projected), projected)
        safe = pipeline.published_metadata({'catalogue': baseline})
        auth = safe['catalogue']['source_resolution']['declarations'][0]['resolution']['endpoints'][0]['authorization']
        self.assertEqual(auth['parameter_name'], 'Authorization')
        self.assertEqual(auth['info_url'], 'https://provider.test/docs')
        self.assertEqual(pipeline.published_metadata(safe), safe)

    def reference_lifecycle_entry(self, url, held=None):
        index={'state':'available','by_id':{'static':[{'feed':{'id':'static','spec':'gtfs','urls':{'static_current':url}},
            'url':'https://github.test/pin/data.json','pointer':'/feeds/0','blob_sha':'a'*40}]}}
        definition=('xx',{'name':'rail','type':'transitland-atlas','transitland-atlas-id':'static','skip':True},'https://github.test/xx.json')
        row=pipeline.registry.build_catalogue([],[definition],[],'b'*40,index)[0][0]
        if held:self.add_lifecycle_hold(row,held)
        return pipeline.discover([row],{})[0]

    def add_lifecycle_hold(self,row,url,access='authorization_required'):
        row['source_resolution']['ordinary_static_declarations'].append({'type':'http','spec':'gtfs','url':url,
            'url_sha256':pipeline.source_url_fingerprint(url),'access_state':access,'upstream_skip':True,
            'definition':{'url':'https://github.test/xx.json','pointer':'/sources/1','sha256':'c'*64}})

    def test_reference_holds_stop_initial_range_full_and_conditional_redirects(self):
        for phase in ['initial','range','full','conditional']:
            with self.subTest(phase=phase):
                a,ah=self.server(self.archive());b,bh=self.server(self.archive());entry=self.reference_lifecycle_entry(a,b)
                if phase=='initial':
                    ah['redirect']=b
                    with self.assertRaises(pipeline.SourceRetrievalError) as failure:
                        pipeline.fetch_alternative(entry,self.root/(phase+'.zip'),1000000)
                    self.assertEqual(failure.exception.attempts[0]['code'],'source_access_hold')
                elif phase in ('range','full'):
                    checked=pipeline.CheckedRequests(entry,a)
                    remote=pipeline.RemoteZip(a,1000000,policy=checked.policy,checked_requests=checked)
                    ah['redirect']=b
                    with self.assertRaises(pipeline.SourceAccessHold):
                        remote.range(0,1) if phase=='range' else remote.download()
                else:
                    cache=self.root/'conditional-cache';output=self.root/'conditional-out';cache.mkdir()
                    pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                    ah['redirect']=b
                    with self.assertRaises(pipeline.SourceRetrievalError):
                        pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                self.assertEqual(bh['requests'],[],'held hop must fail before its socket request')

    def test_reference_redirect_hold_preserves_a_genuinely_public_fallback(self):
        a,ah=self.server(self.archive());b,bh=self.server(self.archive());c,ch=self.server(self.archive());ah['redirect']=b.replace('/feed.zip','/%66eed.zip')
        entry=self.reference_lifecycle_entry(a,b);row=entry['catalogue']
        row['lineage'].append({'catalogue':'mobility-database','id':'fallback','url':pipeline.registry.MOBILITY_CSV,
            'source':c,'status':'','authentication_type':'0'})
        self.assertEqual(pipeline.source_candidates(entry),[a,c])
        meta,attempts=pipeline.fetch_alternative(entry,self.root/'fallback.zip',1000000)
        self.assertEqual(bh['requests'],[]);self.assertTrue(ch['requests'])
        self.assertEqual(attempts[0]['code'],'source_access_hold')
        self.assertEqual(meta['download_url_sha256'],pipeline.source_url_fingerprint(c))
        self.assertTrue(pipeline.request_receipt_valid(meta['request_provenance'],c))

    def test_checked_redirect_chain_blocks_new_holds_and_unknown_old_cache(self):
        import copy
        from urllib.error import URLError
        for held_part in ['terminal','intermediate','old_missing','malformed','artifact_tamper']:
            with self.subTest(held_part=held_part):
                a,ah=self.server(self.archive());b,bh=self.server(self.archive());c,ch=self.server(self.archive())
                ah['redirect']=b;bh['redirect']=c
                entry=self.reference_lifecycle_entry(a);cache=self.root/('cache-'+held_part);cache.mkdir();output=self.root/('out-'+held_part)
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                meta_path=cache/'xx_rail.meta.json';archive_path=cache/'xx_rail.zip';meta=json.loads(meta_path.read_text())
                self.assertEqual(len(meta['request_provenance']['endpoints']),3)
                self.add_lifecycle_hold(entry['catalogue'],b if held_part=='intermediate' else c)
                if held_part=='old_missing':meta.pop('request_provenance')
                elif held_part=='malformed':meta['request_provenance']['unknown']='synthetic-cache-marker'
                elif held_part=='artifact_tamper':archive_path.write_bytes(archive_path.read_bytes()+b'synthetic-tail')
                meta_path.write_text(json.dumps(meta));before=meta_path.read_bytes();archive_before=archive_path.read_bytes();target_requests=len(ch['requests'])
                with patch.object(pipeline,'get',side_effect=URLError('offline fixture')):
                    with self.assertRaises(pipeline.SourceRetrievalError) as failed:
                        pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                self.assertIn('source_cache_identity_unresolved' if held_part in ('old_missing','malformed','artifact_tamper') else 'source_cache_access_hold',{a['code'] for a in failed.exception.attempts})
                self.assertEqual(pipeline.classify_failure(failed.exception)[0],'unresolved_source_cache_identity' if held_part in ('old_missing','malformed','artifact_tamper') else 'source_access_review')
                self.assertEqual(meta_path.read_bytes(),before);self.assertEqual(archive_path.read_bytes(),archive_before)
                self.assertEqual(len(ch['requests']),target_requests,'offline cache rejection is not a new held-target request')
                self.assertNotIn('synthetic-cache-marker',str(failed.exception))

    def test_public_reference_cache_without_receipt_requires_fresh_evidence(self):
        from urllib.error import URLError
        url,_=self.server(self.archive());entry=self.reference_lifecycle_entry(url)
        cache=self.root/'legacy-reference';cache.mkdir();output=self.root/'legacy-reference-out'
        pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
        path=cache/'xx_rail.meta.json';meta=json.loads(path.read_text());meta.pop('request_provenance');path.write_text(json.dumps(meta))
        before=path.read_bytes();archive=(cache/'xx_rail.zip').read_bytes()
        with patch.object(pipeline,'get',side_effect=URLError('offline fixture')):
            with self.assertRaises(pipeline.SourceRetrievalError) as failed:
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
        self.assertEqual(pipeline.classify_failure(failed.exception)[0],'unresolved_source_cache_identity')
        self.assertEqual(path.read_bytes(),before);self.assertEqual((cache/'xx_rail.zip').read_bytes(),archive)
        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
        self.assertEqual(result['status'],'compiled');self.assertFalse(result['source'].get('offline_cached',False))
        self.assertTrue(pipeline.request_receipt_valid(json.loads(path.read_text())['request_provenance'],url))

    def test_reference_terminal_binds_conditional_and_range_validators(self):
        for phase in ['conditional_public_200','conditional_changed_304','range','full']:
            with self.subTest(phase=phase):
                a,ah=self.server(self.archive());b,bh=self.server(self.archive());c,ch=self.server(self.archive());ah['redirect']=b
                entry=self.reference_lifecycle_entry(a)
                if phase.startswith('conditional'):
                    cache=self.root/phase;cache.mkdir();output=self.root/(phase+'-out')
                    pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                    ah['redirect']=c
                    if phase.endswith('304'):ch['force_304']=True
                    if phase.endswith('304'):
                        with self.assertRaises(pipeline.SourceRetrievalError) as failed:
                            pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                        self.assertIn('source_identity_changed',{a['code'] for a in failed.exception.attempts})
                    else:
                        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                        self.assertEqual(result['acquisition_metrics'].get('conditional_not_modified',0),0)
                        receipt=json.loads((cache/'xx_rail.meta.json').read_text())['request_provenance']
                        self.assertEqual(receipt['terminal_resource_sha256'],pipeline.request_resource_hash(c))
                    self.assertTrue(all(pair==(None,None) for pair in ch['conditional_requests']))
                else:
                    checked=pipeline.CheckedRequests(entry,a)
                    remote=pipeline.RemoteZip(a,1000000,policy=checked.policy,checked_requests=checked)
                    ah['redirect']=c
                    with self.assertRaises(pipeline.SourceIdentityChanged):
                        remote.range(0,1) if phase=='range' else remote.download()
                    self.assertTrue(all(value is None for value in ch['range_validators']))

    def test_reference_receipts_are_bounded_secret_free_and_cover_no_rail(self):
        url,held=self.server(self.archive(rail=False));entry=self.reference_lifecycle_entry(url)
        cache=self.root/'no-rail-receipt';cache.mkdir()
        result=pipeline.compile_entry(entry,cache,self.root/'no-rail-out','2026-10-05',None,1000000,pipeline.PROFILES)
        self.assertEqual(result['status'],'no_rail')
        receipt=json.loads((cache/'xx_rail.meta.json').read_text())['request_provenance']
        self.assertEqual(receipt['artifact_kind'],'routes');self.assertTrue(pipeline.request_receipt_valid(receipt,url))
        checked=pipeline.CheckedRequests(entry,'https://public.test/feed?region=synthetic-private-value')
        checked.policy('https://public.test/feed?region=synthetic-private-value');checked.response('https://public.test/feed?region=synthetic-private-value')
        safe=checked.receipt(b'fixture');self.assertNotIn('synthetic-private-value',json.dumps(safe))
        self.assertTrue(pipeline.request_receipt_valid(safe,'https://public.test/feed?region=synthetic-private-value'))
        for n in range(pipeline.MAX_CHECKED_ENDPOINTS-1):checked.policy('https://public.test/'+str(n))
        with self.assertRaisesRegex(ValueError,'endpoint budget'):checked.policy('https://public.test/overflow')

    def test_reference_cache_metadata_reader_is_bounded_and_does_not_echo_invalid_bytes(self):
        from urllib.error import URLError
        for metadata in [b'{synthetic-cache-private-marker', b'[]', b' '* (pipeline.MAX_REFERENCE_CACHE_METADATA_BYTES+1)]:
            url,_=self.server(self.archive());entry=self.reference_lifecycle_entry(url)
            cache=self.root/('metadata-'+str(len(metadata)));cache.mkdir();output=cache/'out'
            pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
            path=cache/'xx_rail.meta.json';path.write_bytes(metadata);archive=(cache/'xx_rail.zip').read_bytes()
            with patch.object(pipeline,'get',side_effect=URLError('offline fixture')):
                with self.assertRaises(pipeline.SourceRetrievalError) as failed:
                    pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
            self.assertEqual(pipeline.classify_failure(failed.exception)[0],'unresolved_source_cache_identity')
            self.assertNotIn('synthetic-cache-private-marker',str(failed.exception))
            self.assertEqual(path.read_bytes(),metadata);self.assertEqual((cache/'xx_rail.zip').read_bytes(),archive)

    def test_reference_receipt_commits_only_successful_retry_chains(self):
        a,ah=self.server(self.archive());b,bh=self.server(self.archive());failed,fh=self.server(self.archive())
        ah['redirect_sequence']=[failed];ah['redirect']=b;fh['retry_after']='0'
        entry=self.reference_lifecycle_entry(a);cache=self.root/'retry-chains';cache.mkdir();output=cache/'out'
        with patch.object(pipeline.time,'sleep'):
            pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
        receipt=json.loads((cache/'xx_rail.meta.json').read_text())['request_provenance']
        identities={e['url_sha256'] for e in receipt['endpoints']}
        self.assertEqual(identities,{pipeline.source_url_fingerprint(a),pipeline.source_url_fingerprint(b)})
        self.assertTrue(fh['requests'],'the failed hop was observed but supplied no accepted archive bytes')
        self.add_lifecycle_hold(entry['catalogue'],failed);failed_count=len(fh['requests'])
        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
        self.assertEqual(result['status'],'compiled');self.assertEqual(len(fh['requests']),failed_count)

    def test_reference_same_terminal_304_preserves_checked_hop_history(self):
        from urllib.error import URLError
        a,ah=self.server(self.archive());b,bh=self.server(self.archive());c,ch=self.server(self.archive());ah['redirect']=b;bh['redirect']=c
        entry=self.reference_lifecycle_entry(a);cache=self.root/'same-terminal';cache.mkdir();output=self.root/'same-terminal-out'
        pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
        before=json.loads((cache/'xx_rail.meta.json').read_text())['request_provenance'];ah['redirect']=c
        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
        self.assertEqual(result['acquisition_metrics']['conditional_not_modified'],1)
        after=json.loads((cache/'xx_rail.meta.json').read_text())['request_provenance']
        self.assertEqual(after['artifact_sha256'],before['artifact_sha256']);self.assertEqual(len(after['endpoints']),3)
        self.assertTrue(all(pair==(None,None) for pair in ah['conditional_requests']))
        self.assertIn(('"one"',None),ch['conditional_requests'])
        self.add_lifecycle_hold(entry['catalogue'],b)
        with patch.object(pipeline,'get',side_effect=URLError('offline fixture')):
            with self.assertRaises(pipeline.SourceRetrievalError) as failed:
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
        self.assertIn('source_cache_access_hold',{a['code'] for a in failed.exception.attempts})

    def test_reference_redirect_resource_and_redacted_uncertainty_controls(self):
        for query,redacted,allowed in [('one',False,False),('two',False,True),('two',True,False)]:
            with self.subTest(query=query,redacted=redacted):
                a,ah=self.server(self.archive());b,bh=self.server(self.archive());ah['redirect']=b+'?region='+query+'#redirect'
                held=b+'?region=one#declared';entry=self.reference_lifecycle_entry(a,held)
                if redacted:entry['catalogue']['source_resolution']['ordinary_static_declarations'][0]['url']=pipeline.registry.references.reference_display_url(held)
                if allowed:
                    with pipeline.get(a,policy=lambda target:pipeline.source_policy(entry,target)) as response:response.read()
                    self.assertTrue(bh['requests'])
                else:
                    with self.assertRaises(pipeline.SourceAccessHold):pipeline.get(a,policy=lambda target:pipeline.source_policy(entry,target))
                    self.assertEqual(bh['requests'],[])

    def test_versioned_resource_syntax_vectors_and_legacy_terms_compatibility(self):
        refs = pipeline.registry.references
        vectors = json.loads((Path(__file__).parent/'fixtures/service-frequency/resource-syntax-v2.json').read_text())
        self.assertEqual(refs.RESOURCE_NORMALIZATION, vectors['normalization'])
        for case in vectors['canonical']:
            self.assertEqual(list(refs.resource_key(case['url'])), case['key'])
        for case in vectors['pairs']:
            with self.subTest(case=case):
                self.assertTrue(refs.reference_url_valid(case['a']) and refs.reference_url_valid(case['b']))
                self.assertEqual(refs.resource_key(case['a']) == refs.resource_key(case['b']), case['equal'])
                self.assertNotEqual(pipeline.source_url_fingerprint(case['a']), pipeline.source_url_fingerprint(case['b']))
        for url in vectors['invalid']:
            self.assertIsNone(refs.resource_key(url))
            entry = self.reference_lifecycle_entry('https://public.test/feed')
            with patch.object(pipeline,'resolve_public_addresses') as dns:
                with self.assertRaises(pipeline.UnsafeSourceURL): pipeline.get(url,policy=lambda target:pipeline.source_policy(entry,target))
                dns.assert_not_called()
        # Existing global terms decisions keep their prior lexical contract.
        held, other = 'https://public.test/%66eed', 'https://public.test/feed'
        legacy = {'catalogue':{},'denied_source_urls':[held]}
        self.assertNotEqual(pipeline.acquisition_url_key(held), pipeline.acquisition_url_key(other))
        pipeline.source_policy(legacy,other)
        with self.assertRaises(pipeline.SourcePolicyError): pipeline.source_policy(legacy,held)

    def test_resource_syntax_holds_candidates_and_current_cache_identities(self):
        vectors = json.loads((Path(__file__).parent/'fixtures/service-frequency/resource-syntax-v2.json').read_text())
        path = self.root/'syntax-cache.zip'; data = self.archive(); path.write_bytes(data)
        for case in vectors['pairs']:
            with self.subTest(case=case):
                entry = self.reference_lifecycle_entry(case['a'])
                checked = pipeline.CheckedRequests(entry,case['a']);checked.begin();checked.policy(case['a']);checked.response(case['a'])
                receipt = checked.receipt(data)
                self.add_lifecycle_hold(entry['catalogue'],case['b'])
                self.assertEqual(bool(pipeline.source_candidates(entry)),not case['equal'])
                self.assertEqual(pipeline.reference_cache_state(entry,{'request_provenance':receipt},path,case['a']), 'held' if case['equal'] else 'verified')
                if case['equal']:
                    with patch.object(pipeline,'resolve_public_addresses') as dns:
                        with self.assertRaises(pipeline.SourceAccessHold): pipeline.get(case['a'],policy=lambda url:pipeline.source_policy(entry,url))
                        dns.assert_not_called()

    def test_resource_syntax_holds_redirects_and_binds_equivalent_terminals(self):
        for phase in ['initial','range','full','conditional']:
            a,ah=self.server(self.archive());b,bh=self.server(self.archive())
            target=b.replace('/feed.zip','/a%2fb');held=b.replace('/feed.zip','/a%2Fb')
            entry=self.reference_lifecycle_entry(a,held)
            if phase=='initial':
                ah['redirect']=target
                with self.assertRaises(pipeline.SourceRetrievalError):pipeline.fetch_alternative(entry,self.root/'blocked.zip',1000000)
            elif phase in ('range','full'):
                checked=pipeline.CheckedRequests(entry,a);remote=pipeline.RemoteZip(a,1000000,policy=checked.policy,checked_requests=checked)
                ah['redirect']=target
                with self.assertRaises(pipeline.SourceAccessHold):remote.range(0,1) if phase=='range' else remote.download()
            else:
                cache=self.root/'syntax-conditional';cache.mkdir();output=cache/'out'
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                ah['redirect']=target
                with self.assertRaises(pipeline.SourceRetrievalError):pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
            self.assertEqual(bh['requests'],[])
        a,ah=self.server(self.archive());b,bh=self.server(self.archive())
        first=b.replace('/feed.zip','/region/../a%2Fb');second=b.replace('/feed.zip','/a%2fb')
        ah['redirect']=first;entry=self.reference_lifecycle_entry(a);cache=self.root/'syntax-equivalent';cache.mkdir();output=cache/'out'
        pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
        ah['redirect']=second
        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
        self.assertEqual(result['acquisition_metrics']['conditional_not_modified'],1)
        receipt=json.loads((cache/'xx_rail.meta.json').read_text())['request_provenance']
        self.assertEqual(receipt['schema'],2);self.assertEqual(receipt['resource_normalization'],'http-resource-syntax-v2')
        self.assertEqual({e['url_sha256'] for e in receipt['endpoints']},{pipeline.source_url_fingerprint(x) for x in [a,first,second]})
        self.assertIn(('"one"',None),bh['conditional_requests'])

    def test_schema_one_receipts_are_strictly_validated_without_new_identity_authority(self):
        import copy
        from urllib.error import URLError
        for mode in ['public_offline','held','extra_old','bad_old_hash','unknown_current','fresh']:
            a,ah=self.server(self.archive());b,bh=self.server(self.archive())
            terminal=b.replace('/feed.zip','/a%2fb')+'?selector=synthetic-value%3a'
            ah['redirect']=terminal;entry=self.reference_lifecycle_entry(a)
            cache=self.root/('syntax-schema1-'+mode);cache.mkdir();output=cache/'out'
            pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
            meta_path=cache/'xx_rail.meta.json';meta=json.loads(meta_path.read_text());old=meta['request_provenance']
            old['schema']=1;old.pop('resource_normalization');urls={pipeline.source_url_fingerprint(x):x for x in [a,terminal]}
            old['terminal_resource_sha256']=pipeline.request_resource_hash(terminal,legacy=True)
            for endpoint in old['endpoints']:
                endpoint['resource_sha256']=pipeline.request_resource_hash(urls[endpoint['url_sha256']],legacy=True)
                endpoint['visible_resource_sha256']=pipeline.request_resource_hash(endpoint['url'],legacy=True)
            self.assertTrue(pipeline.request_receipt_valid(old,a))
            if mode=='held':self.add_lifecycle_hold(entry['catalogue'],terminal.replace('%2f','%2F').replace('%3a','%3A'))
            elif mode=='extra_old':old['unexpected']='synthetic'
            elif mode=='bad_old_hash':old['endpoints'][0]['visible_resource_sha256']='0'*64
            elif mode=='unknown_current':old['schema']=2;old['resource_normalization']='unknown'
            meta_path.write_text(json.dumps(meta));before_meta=meta_path.read_bytes();before_archive=(cache/'xx_rail.zip').read_bytes();old_copy=copy.deepcopy(old)
            if mode=='fresh':
                result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                current=json.loads(meta_path.read_text())['request_provenance']
                self.assertEqual(current['schema'],2);self.assertEqual(current['resource_normalization'],'http-resource-syntax-v2')
                self.assertEqual(result['acquisition_metrics'].get('conditional_not_modified',0),0)
            else:
                with patch.object(pipeline,'get',side_effect=URLError('offline fixture')):
                    if mode=='public_offline':
                        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                        after=json.loads(meta_path.read_text());self.assertTrue(result['source']['offline_cached'])
                        self.assertEqual(after['request_provenance'],old_copy)
                        self.assertEqual(after['checked'],meta['checked']);self.assertEqual(after['retrieved'],meta['retrieved'])
                    else:
                        with self.assertRaises(pipeline.SourceRetrievalError) as failed:pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                        self.assertEqual(pipeline.classify_failure(failed.exception)[0],'unresolved_source_cache_identity')
                        self.assertEqual(meta_path.read_bytes(),before_meta)
                self.assertEqual((cache/'xx_rail.zip').read_bytes(),before_archive)

    def policy_receipt(self, urls, data, version=2):
        ends=[{'url':pipeline.redacted_source_url(url),'url_sha256':pipeline.source_url_fingerprint(url),
            'resource_sha256':pipeline.request_resource_hash(url,legacy=version==1),
            'visible_resource_sha256':pipeline.request_resource_hash(pipeline.redacted_source_url(url),legacy=version==1)} for url in urls]
        return {'schema':version,**({'resource_normalization':pipeline.registry.references.RESOURCE_NORMALIZATION} if version==2 else {}),
            'candidate_sha256':pipeline.source_url_fingerprint(urls[0]),'terminal_resource_sha256':ends[-1]['resource_sha256'],
            'artifact_kind':'archive','artifact_sha256':pipeline.hashlib.sha256(data).hexdigest(),
            'endpoints':list({x['url_sha256']:x for x in ends}.values())}

    def test_reference_cache_policy_checks_every_endpoint_before_schema_one_compatibility(self):
        import copy
        data=self.archive();path=self.root/'policy-matrix.zip';path.write_bytes(data)
        a='https://candidate.test/feed';b='https://public.test/feed';c='https://terminal.test/feed'
        for version in [1,2]:
            for position in ['candidate','intermediate','terminal']:
                urls=[a,b,c];index={'candidate':0,'intermediate':1,'terminal':2}[position]
                entry=self.reference_lifecycle_entry(a)
                receipt=self.policy_receipt(urls,data,version);meta={'request_provenance':receipt}
                self.assertEqual(pipeline.reference_cache_state(entry,meta,path,a),'legacy_public_unverified' if version==1 else 'verified')
                entry['denied_source_urls']=[urls[index]]
                self.assertEqual(pipeline.reference_cache_state(entry,meta,path,a),'policy_blocked')
                entry['denied_source_urls']=[None,'not a URL',urls[index]]
                self.assertEqual(pipeline.reference_cache_state(entry,meta,path,a),'policy_blocked','malformed unrelated entries cannot remove a valid denial')
                entry['denied_source_urls']=None
                self.assertEqual(pipeline.reference_cache_state(entry,meta,path,a),'policy_unverified')
                entry.pop('denied_source_urls');urls[index]='https://provider.ru/feed';candidate=urls[0]
                receipt=self.policy_receipt(urls,data,version)
                entry=self.reference_lifecycle_entry(candidate)
                expected='legacy_public_unverified' if version==1 else 'verified'
                self.assertEqual(pipeline.reference_cache_state(entry,{'request_provenance':receipt},path,candidate),expected)
                entry['denied_source_urls']=[urls[index]]
                self.assertEqual(pipeline.reference_cache_state(entry,{'request_provenance':receipt},path,candidate),'policy_blocked')
                self.assertEqual(path.read_bytes(),data)
            row=self.reference_lifecycle_entry(a)
            self.assertEqual(pipeline.reference_cache_state(row,{},path,a),'destination_unverified')
            self.assertEqual(pipeline.reference_cache_state({'catalogue':{}},{},path,a),'legacy')

    def test_reference_cache_query_policy_uncertainty_preserves_lexical_semantics(self):
        import copy
        data=self.archive();path=self.root/'policy-query.zip';path.write_bytes(data);a='https://candidate.test/feed'
        cases=[
            ('https://public.test/feed','https://PUBLIC.test:443/feed#fragment','policy_blocked'),
            ('https://public.test/feed?','https://public.test/feed#fragment','policy_blocked'),
            ('https://public.test/a%2fb','https://public.test/a%2Fb','eligible'),
            ('https://public.test/a/../feed','https://public.test/feed','eligible'),
            ('https://public.test/feed?mode=synthetic-one','https://public.test/feed?mode=synthetic-one','policy_blocked'),
            ('https://public.test/feed?mode=synthetic-one','https://PUBLIC.test:443/feed?mode=synthetic-one#fragment','policy_unverified'),
            ('https://public.test/feed?mode=synthetic-one','https://public.test/feed?mode=synthetic-two','policy_unverified'),
            ('https://public.test/feed?mode=synthetic-one','https://other.test/feed?mode=synthetic-two','eligible'),
            ('https://public.test/feed?mode=synthetic-one','https://public.test/other?mode=synthetic-two','eligible'),
            ('https://public.test/feed?mode=synthetic-one','https://public.test/feed?other=synthetic-two','eligible'),
            ('https://public.test/feed?a=one&b=two','https://public.test/feed?b=two&a=one','eligible'),
            ('https://public.test/feed?a=one&a=two','https://public.test/feed?a=two&a=one','policy_unverified'),
            ('https://public.test/feed?%6dode=one','https://public.test/feed?mode=one','policy_unverified'),
            ('https://public.test/feed?flag','https://public.test/feed?flag=','policy_unverified'),
            ('https://public.test/feed?mode=one','https://public.test/feed?'+('&'.join('x'+str(i)+'=v' for i in range(129))),'policy_unverified'),
            ('https://public.test/feed?mode=one','https://other.test/feed?'+('&'.join('x'+str(i)+'=v' for i in range(129))),'eligible')]
        for version in [1,2]:
            for target,denied,expected in cases:
                receipt=self.policy_receipt([a,target],data,version);entry=self.reference_lifecycle_entry(a);entry['denied_source_urls']=[denied]
                state=pipeline.reference_cache_state(entry,{'request_provenance':receipt},path,a)
                self.assertEqual(state,('legacy_public_unverified' if version==1 else 'verified') if expected=='eligible' else expected)
            original='https://public.test/feed?mode=synthetic-one'
            entry=self.reference_lifecycle_entry(original);entry['denied_source_urls']=['https://public.test/feed?mode=synthetic-two']
            receipt=self.policy_receipt([original],data,version)
            self.assertEqual(pipeline.reference_cache_state(entry,{'request_provenance':receipt},path,original),'legacy_public_unverified' if version==1 else 'verified','an available raw original preserves genuinely distinct values')
            # A retained candidate hash cannot stand in for a different endpoint.
            changed=copy.deepcopy(receipt);other=self.policy_receipt(['https://different.test/feed?mode=one'],data,version)['endpoints'][0]
            other['url_sha256']=pipeline.source_url_fingerprint(original);changed['endpoints']=[other];changed['terminal_resource_sha256']=other['resource_sha256']
            self.assertTrue(pipeline.request_receipt_valid(changed,original))
            self.assertEqual(pipeline.reference_cache_state(entry,{'request_provenance':changed},path,original),'invalid')
            entry['denied_source_urls']=[original]
            changed=copy.deepcopy(receipt);changed['endpoints'][0]['resource_sha256']='0'*64;changed['terminal_resource_sha256']='0'*64
            self.assertEqual(pipeline.reference_cache_state(entry,{'request_provenance':changed},path,original),'invalid')

    def test_changed_reference_cache_policy_never_resurrects_bytes_after_outage(self):
        from urllib.error import URLError
        for version in [1,2]:
            for mode in ['denied','uncertain','missing','allowed','fallback']:
                a,ah=self.server(self.archive());b,bh=self.server(self.archive());c,ch=self.server(self.archive())
                target=b+('?mode=synthetic-one' if mode=='uncertain' else '');ah['redirect']=target
                entry=self.reference_lifecycle_entry(a);cache=self.root/f'policy-outage-{version}-{mode}';cache.mkdir();output=cache/'out'
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                meta_path=cache/'xx_rail.meta.json';meta=json.loads(meta_path.read_text());archive=(cache/'xx_rail.zip').read_bytes()
                meta['request_provenance']=self.policy_receipt([a,target],archive,version)
                if mode=='missing':meta.pop('request_provenance')
                elif mode=='uncertain':entry['denied_source_urls']=[b+'?mode=synthetic-two']
                elif mode!='allowed':entry['denied_source_urls']=[target]
                else:entry['denied_source_urls']=[b.replace('/feed.zip','/different.zip')]
                meta_path.write_text(json.dumps(meta));before_meta=meta_path.read_bytes();before_compiled=(output/'feeds/xx_rail.json.gz').read_bytes()
                get=pipeline.get;seen=[]
                def offline(url,headers=None,**kwargs):
                    seen.append((url,dict(headers or {})))
                    if mode=='fallback' and url==c:return get(url,headers,**kwargs)
                    raise URLError('synthetic offline fixture')
                if mode=='fallback':entry['catalogue']['lineage'].append({'catalogue':'mobility-database','id':'fallback','url':pipeline.registry.MOBILITY_CSV,'source':c,'status':'','authentication_type':'0'})
                with patch.object(pipeline,'get',side_effect=offline):
                    if mode in ('allowed','fallback'):
                        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                        self.assertEqual(result['status'],'compiled')
                        self.assertEqual(bool(result['source'].get('offline_cached')),mode=='allowed')
                    else:
                        with self.assertRaises(pipeline.SourceRetrievalError) as failed:pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                        expected={'denied':'source_cache_policy_restriction','uncertain':'unresolved_source_cache_policy','missing':'unresolved_source_cache_identity'}[mode]
                        self.assertEqual(pipeline.classify_failure(failed.exception),(expected,'retrieval'))
                        self.assertNotIn('synthetic-one',json.dumps(failed.exception.attempts));self.assertNotIn('synthetic-two',json.dumps(failed.exception.attempts))
                        self.assertEqual(meta_path.read_bytes(),before_meta);self.assertEqual((output/'feeds/xx_rail.json.gz').read_bytes(),before_compiled)
                if mode!='fallback':self.assertEqual((cache/'xx_rail.zip').read_bytes(),archive)
                if mode!='allowed':self.assertTrue(all('If-None-Match' not in headers and 'If-Modified-Since' not in headers for _,headers in seen))
                if mode=='fallback':self.assertEqual(json.loads(meta_path.read_text())['download_url_sha256'],pipeline.source_url_fingerprint(c))

    def test_provider_policy_changed_after_mocked_checked_cache_is_not_offline_permission(self):
        from urllib.error import URLError
        data=self.archive();a='https://candidate.test/feed';target='https://provider.ru/feed'
        class Response(io.BytesIO):
            status=200
            url=target
            headers={'ETag':'"synthetic"','Content-Length':str(len(data))}
        def synthetic_get(url,headers=None,**kwargs):
            kwargs['policy'](url);kwargs['policy'](target)
            return Response(data)
        for version in [1,2]:
            entry=self.reference_lifecycle_entry(a);cache=self.root/f'provider-policy-{version}';cache.mkdir();output=cache/'out'
            with patch.object(pipeline,'get',side_effect=synthetic_get):
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
            path=cache/'xx_rail.zip';meta_path=cache/'xx_rail.meta.json';meta=json.loads(meta_path.read_text())
            meta['request_provenance']=self.policy_receipt([a,target],path.read_bytes(),version);meta_path.write_text(json.dumps(meta));before=meta_path.read_bytes()
            self.assertEqual(pipeline.reference_cache_state(entry,meta,path,a),
                             'legacy_public_unverified' if version==1 else 'verified')
            entry['denied_source_urls']=[target]
            self.assertEqual(pipeline.reference_cache_state(entry,meta,path,a),'policy_blocked')
            with patch.object(pipeline,'get',side_effect=URLError('synthetic outage')):
                with self.assertRaises(pipeline.SourceRetrievalError) as failed:pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
            self.assertEqual(pipeline.classify_failure(failed.exception)[0],'source_cache_policy_restriction');self.assertEqual(meta_path.read_bytes(),before)
            self.assertEqual(path.read_bytes(),data)

    def test_reference_userinfo_grammar_and_safe_projection(self):
        import copy
        refs=pipeline.registry.references
        vectors=json.loads((Path(__file__).parent/'fixtures/service-frequency/resource-syntax-v2.json').read_text())['userinfo_admission']
        baseline=self.projection_fixture()
        for url in vectors['unsupported']:
            self.assertFalse(refs.reference_url_valid(url));self.assertIsNone(refs.resource_key(url))
            row=copy.deepcopy(baseline);row['source']=url;row['source_sha256']=pipeline.source_url_fingerprint(url)
            ordinary=row['source_resolution']['ordinary_static_declarations'][0]
            ordinary.update(url=url,url_sha256=row['source_sha256'])
            for value in [pipeline.registry.prepare_catalogue_row(row),pipeline.published_metadata(row)]:
                self.assertEqual(value['source_resolution']['state'],'unresolved')
                self.assertEqual(value['source_sha256'],row['source_sha256'])
                self.assertNotIn('synthetic-user',json.dumps(value));self.assertNotIn('synthetic-pass',json.dumps(value))
                entry=fixture_discover([value],{})[0]
                self.assertEqual(fixture_candidates(entry),[])
            self.assertEqual(pipeline.published_metadata(pipeline.published_metadata(row)),pipeline.published_metadata(row))
        for url in vectors['supported']:
            self.assertTrue(refs.reference_url_valid(url));self.assertIsNotNone(refs.resource_key(url))
        self.assertEqual(fixture_candidates(fixture_discover([baseline],{})[0]),[pipeline.PROCESSED+'xx_rail.gtfs.zip','https://public.test/static'])

    def test_reference_userinfo_metadata_does_not_hide_independent_public_source(self):
        private='https://synthetic-user:synthetic-pass@private.test/rail.zip';public='https://public.test/rail.zip'
        index={'state':'available','by_id':{'static':[{'feed':{'id':'static','spec':'gtfs','urls':{'static_current':private}},
            'url':'https://github.test/pin/data.json','pointer':'/feeds/0','blob_sha':'a'*40}]}}
        definition=('xx',{'name':'rail','type':'transitland-atlas','transitland-atlas-id':'static'},'https://github.test/pin/xx.json')
        for independent in [False,True]:
            definitions=[definition]+([('xx',{'name':'rail','type':'http','url':public},'https://github.test/pin/xx.json')] if independent else [])
            row=fixture_build_catalogue([],definitions,[],'b'*40,index)[0][0]
            entry=fixture_discover([row],{})[0]
            self.assertEqual(entry['status'],'pending' if independent else 'retry_pending')
            self.assertEqual(fixture_candidates(entry),[pipeline.PROCESSED+'xx_rail.gtfs.zip',public] if independent else [])
            self.assertEqual(row['source_resolution']['declarations'][0]['resolution']['state'],'malformed_reference')
            self.assertNotIn('synthetic-user',json.dumps(row));self.assertNotIn('synthetic-pass',json.dumps(row))

    def test_userinfo_receipts_and_transport_never_gain_authority(self):
        import copy
        refs=pipeline.registry.references
        vectors=json.loads((Path(__file__).parent/'fixtures/service-frequency/resource-syntax-v2.json').read_text())['userinfo_admission']
        public='https://public.test/feed';entry=self.reference_lifecycle_entry(public)
        data=b'synthetic archive bytes';path=self.root/'userinfo-cache.zip';path.write_bytes(data)
        for version in [1,2]:
            endpoint=pipeline.request_endpoint(public)
            if version==1:
                endpoint['resource_sha256']=endpoint['visible_resource_sha256']=pipeline.request_resource_hash(public,legacy=True)
            receipt={'schema':version,**({'resource_normalization':refs.RESOURCE_NORMALIZATION} if version==2 else {}),
                'candidate_sha256':pipeline.source_url_fingerprint(public),'terminal_resource_sha256':endpoint['resource_sha256'],
                'artifact_kind':'archive','artifact_sha256':pipeline.hashlib.sha256(data).hexdigest(),'endpoints':[endpoint]}
            self.assertTrue(pipeline.request_receipt_valid(receipt,public))
            self.assertEqual(pipeline.reference_cache_state(entry,{'request_provenance':receipt},path,public),'legacy_public_unverified' if version==1 else 'verified')
            for url in vectors['unsupported']:
                for position in ['candidate','intermediate','terminal']:
                    changed=copy.deepcopy(receipt);candidate=url if position=='candidate' else public
                    if position=='candidate':changed['candidate_sha256']=pipeline.source_url_fingerprint(url)
                    else:
                        bad={**endpoint,'url':url,'url_sha256':pipeline.source_url_fingerprint(url)}
                        changed['endpoints'].insert(0 if position=='intermediate' else len(changed['endpoints']),bad)
                    self.assertFalse(pipeline.request_receipt_valid(changed,candidate))
                    self.assertEqual(pipeline.reference_cache_state(entry,{'request_provenance':changed},path,candidate),'invalid')
                with patch.object(pipeline,'resolve_public_addresses') as dns:
                    with self.assertRaises(pipeline.UnsafeSourceURL):pipeline.get(url,policy=lambda u:pipeline.source_policy(entry,u))
                    dns.assert_not_called()
        self.assertEqual(path.read_bytes(),data)

    def test_reference_host_admission_preserves_supported_keys_and_legacy_transport(self):
        refs=pipeline.registry.references
        vectors=json.loads((Path(__file__).parent/'fixtures/service-frequency/resource-syntax-v2.json').read_text())['host_admission']
        for url in vectors['supported']:
            self.assertTrue(refs.reference_url_valid(url));self.assertTrue(refs.resource_host_supported(url))
            key=refs.legacy_resource_key(url);host=key[1]
            if ':' in host:host=pipeline.ipaddress.IPv6Address(host).compressed
            self.assertEqual(refs.resource_key(url),(key[0],host,key[2],key[3],key[5]))
        for url in vectors['unsupported']:
            self.assertFalse(refs.reference_url_valid(url));self.assertFalse(refs.resource_host_supported(url));self.assertIsNone(refs.resource_key(url))
        for host in ['001.002.003.004','01.02.03.04','0x01020304','16909060','1.2.772','００１.００２.００３.００４']:
            url='http://'+host+'/feed'
            parsed,effective,port=pipeline.parse_acquisition_url(url)
            self.assertEqual(effective,host.encode('idna').decode('ascii'))
            self.assertEqual(pipeline.acquisition_url_key(url),refs.legacy_resource_key(url))
            pipeline.source_policy({'catalogue':{}},url)  # Legacy admission is unchanged.
        # Syntax admission does not override the global public-address boundary.
        self.assertFalse(pipeline.public_address('127.0.0.1'))

    def test_reference_numeric_redirects_stop_before_dns_and_keep_public_fallback(self):
        unsupported=['001.002.003.004','0x01020304','16909060','1.2.772','００１.００２.００３.００４']
        for host in unsupported:
            entry=self.reference_lifecycle_entry('https://public.test/feed')
            with patch.object(pipeline,'resolve_public_addresses') as dns:
                with self.assertRaises(pipeline.UnsafeSourceURL):pipeline.get('http://'+host+'/feed',policy=lambda url:pipeline.source_policy(entry,url))
                dns.assert_not_called()
        for phase in ['initial','range','full','conditional','fallback']:
            a,ah=self.server(self.archive());c,ch=self.server(self.archive());entry=self.reference_lifecycle_entry(a,'http://1.2.3.4/feed')
            target='http://001.002.003.004/feed'
            if phase in ('initial','fallback'):
                ah['redirect']=target
                if phase=='fallback':entry['catalogue']['lineage'].append({'catalogue':'mobility-database','id':'fallback','url':pipeline.registry.MOBILITY_CSV,'source':c,'status':'','authentication_type':'0'})
            elif phase in ('range','full'):
                checked=pipeline.CheckedRequests(entry,a);remote=pipeline.RemoteZip(a,1000000,policy=checked.policy,checked_requests=checked);ah['redirect']=target
            else:
                cache=self.root/'numeric-conditional';cache.mkdir();output=cache/'out'
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES);ah['redirect']=target
            with patch.object(pipeline,'resolve_public_addresses',wraps=pipeline.resolve_public_addresses) as dns:
                if phase=='fallback':
                    meta,attempts=pipeline.fetch_alternative(entry,self.root/'numeric-fallback.zip',1000000)
                    self.assertEqual(meta['download_url_sha256'],pipeline.source_url_fingerprint(c));self.assertTrue(ch['requests'])
                    self.assertEqual(attempts[0]['code'],'unsafe_source_url')
                elif phase=='initial':
                    with self.assertRaises(pipeline.SourceRetrievalError):pipeline.fetch_alternative(entry,self.root/'numeric-blocked.zip',1000000)
                elif phase in ('range','full'):
                    with self.assertRaises(pipeline.UnsafeSourceURL):remote.range(0,1) if phase=='range' else remote.download()
                else:
                    with self.assertRaises(pipeline.SourceRetrievalError):pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                self.assertTrue(all(call.args[0]=='127.0.0.1' for call in dns.call_args_list))

    def test_historical_numeric_host_receipts_cannot_regain_cache_authority(self):
        import copy
        from urllib.error import URLError
        def prior_receipt(urls,data,version):
            def old_hash(url):
                key=pipeline.registry.references.legacy_resource_key(url)
                # These controlled prior URLs use plain /feed paths and query
                # values; the frozen v2 key only removed the empty params slot.
                return pipeline.registry.references.digest(key if version==1 else key[:4]+(key[5],))
            endpoints=[{'url':pipeline.redacted_source_url(url),'url_sha256':pipeline.source_url_fingerprint(url),
                'resource_sha256':old_hash(url),'visible_resource_sha256':old_hash(pipeline.redacted_source_url(url))} for url in urls]
            return {'schema':version,**({'resource_normalization':'http-resource-syntax-v2'} if version==2 else {}),
                'candidate_sha256':pipeline.source_url_fingerprint(urls[0]),'terminal_resource_sha256':old_hash(urls[-1]),
                'artifact_kind':'archive','artifact_sha256':pipeline.hashlib.sha256(data).hexdigest(),'endpoints':endpoints}
        for version in [1,2]:
            for position in ['candidate','intermediate','terminal']:
                a,ah=self.server(self.archive());entry=self.reference_lifecycle_entry(a)
                cache=self.root/f'numeric-cache-{version}-{position}';cache.mkdir();output=cache/'out'
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                path=cache/'xx_rail.zip';meta_path=cache/'xx_rail.meta.json';data=path.read_bytes();meta=json.loads(meta_path.read_text())
                bad='http://001.002.003.004/feed?selector=synthetic-value'
                urls=[bad,a] if position=='candidate' else [a,bad,a] if position=='intermediate' else [a,bad]
                # Deduplicate a repeated candidate/terminal just as the producer.
                receipt=prior_receipt(urls,data,version);receipt['endpoints']=list({x['url_sha256']:x for x in receipt['endpoints']}.values())
                self.assertFalse(pipeline.request_receipt_valid(receipt,urls[0]))
                meta['request_provenance']=receipt;meta['download_url']=pipeline.redacted_source_url(urls[0]);meta['download_url_sha256']=pipeline.source_url_fingerprint(urls[0]);meta_path.write_text(json.dumps(meta));before=meta_path.read_bytes()
                self.assertEqual(pipeline.reference_cache_state(entry,meta,path,urls[0]),'invalid')
                with patch.object(pipeline,'get',side_effect=URLError('offline fixture')):
                    with self.assertRaises(pipeline.SourceRetrievalError) as failed:pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                self.assertEqual(pipeline.classify_failure(failed.exception)[0],'unresolved_source_cache_identity')
                self.assertEqual(path.read_bytes(),data);self.assertEqual(meta_path.read_bytes(),before)
                if position=='candidate':
                    evidence=next(x for x in failed.exception.attempts if x['code']=='source_cache_identity_unresolved')
                    self.assertEqual(evidence['url'],'');self.assertNotIn('url_sha256',evidence)
                    result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
                    self.assertEqual(result['status'],'compiled')
                    current=json.loads(meta_path.read_text())
                    self.assertEqual(current['download_url_sha256'],pipeline.source_url_fingerprint(a))
                    self.assertTrue(pipeline.request_receipt_valid(current['request_provenance'],a))

    def test_unmatched_receipt_diagnosis_does_not_change_legacy_outage(self):
        from urllib.error import URLError
        url,_=self.server(self.archive())
        entry=pipeline.discover([{'filename':'xx_rail.gtfs.zip','source':url,'delivery':'direct'}],{})[0]
        cache=self.root/'legacy-unmatched-receipt';cache.mkdir();output=cache/'out'
        pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
        meta_path=cache/'xx_rail.meta.json';meta=json.loads(meta_path.read_text());archive=(cache/'xx_rail.zip').read_bytes()
        historical='http://001.002.003.004/feed'
        meta.update(download_url=historical,download_url_sha256=pipeline.source_url_fingerprint(historical),request_provenance={'schema':2})
        meta_path.write_text(json.dumps(meta));before=meta_path.read_bytes()
        with patch.object(pipeline,'get',side_effect=URLError('offline fixture')):
            with self.assertRaises(pipeline.SourceRetrievalError) as failed:pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1000000,pipeline.PROFILES)
        self.assertEqual(pipeline.classify_failure(failed.exception)[0],'source_retrieval_error')
        self.assertEqual({x['code'] for x in failed.exception.attempts},{'connection_error'})
        self.assertEqual(meta_path.read_bytes(),before);self.assertEqual((cache/'xx_rail.zip').read_bytes(),archive)

    def test_retry_after_receipts_survive_two_runs_without_early_requests(self):
        from email.utils import formatdate
        from urllib.error import HTTPError
        start=1791536400.0
        for hint,delay in [('120',120),(formatdate(start+3600,usegmt=True),3600),('31536000',31536000)]:
            with self.subTest(hint=hint):
                clock=[start];cache=self.root/('retry-'+str(delay))
                url='https://operator.example/feed.zip?selector=fixture-value'
                def unavailable(request,**kwargs):
                    raise HTTPError(request.full_url,429,'Ignore echoed private text',{'Retry-After':hint},io.BytesIO())
                with patch.object(pipeline.time,'time',side_effect=lambda:clock[0]), \
                     patch.object(pipeline.time,'sleep') as sleep, \
                     patch.object(pipeline,'urlopen',side_effect=unavailable) as request:
                    with self.assertRaises(HTTPError):
                        pipeline.get(url,retry_state=pipeline.retry.RetryAfterCache(cache))
                    self.assertEqual(request.call_count,1)
                    clock[0]+=delay-1
                    with self.assertRaises(pipeline.retry.RetryAfterDeferred) as caught:
                        pipeline.get(url,retry_state=pipeline.retry.RetryAfterCache(cache))
                    self.assertEqual(caught.exception.not_before,start+delay)
                    self.assertEqual(request.call_count,1)
                    sleep.assert_not_called()
                receipt=next((cache/'retry-after').glob('*.json'))
                raw=receipt.read_text();self.assertNotIn('fixture-value',raw);self.assertNotIn('operator.example',raw)
                clock[0]=start+delay
                with patch.object(pipeline.time,'time',side_effect=lambda:clock[0]), \
                     patch.object(pipeline,'urlopen',return_value=io.BytesIO(b'ok')) as request:
                    with pipeline.get(url,retry_state=pipeline.retry.RetryAfterCache(cache)) as response:
                        self.assertEqual(response.read(),b'ok')
                    request.assert_called_once()
                self.assertFalse(receipt.exists())

    def test_retry_after_last_attempt_is_remembered_but_404_and_bad_hints_are_not(self):
        from urllib.error import HTTPError
        clock=[1791536400.0];cache=self.root/'last-attempt';url='https://operator.example/feed.zip'
        calls=[]
        def unavailable(request,**kwargs):
            calls.append(clock[0])
            raise HTTPError(request.full_url,503,'Unavailable',{'Retry-After':'120'} if len(calls)==3 else {},io.BytesIO())
        with patch.object(pipeline.time,'time',side_effect=lambda:clock[0]), \
             patch.object(pipeline.time,'sleep',side_effect=lambda delay:clock.__setitem__(0,clock[0]+delay)), \
             patch.object(pipeline,'urlopen',side_effect=unavailable):
            with self.assertRaises(HTTPError):pipeline.get(url,retry_state=pipeline.retry.RetryAfterCache(cache))
            with self.assertRaises(pipeline.retry.RetryAfterDeferred):
                pipeline.get(url,retry_state=pipeline.retry.RetryAfterCache(cache))
        self.assertEqual(len(calls),3)
        for code,hint,count in [(404,'120',1),(503,'invalid',3),(503,'0',3),
                                (503,'Thu, 01 Jan 1970 00:00:00 GMT',3)]:
            with self.subTest(code=code,hint=hint):
                other=self.root/('no-hold-'+str(code)+'-'+str(len(hint)))
                def response(request,**kwargs):
                    raise HTTPError(request.full_url,code,'Failure',{'Retry-After':hint},io.BytesIO())
                with patch.object(pipeline,'urlopen',side_effect=response) as request, patch.object(pipeline.time,'sleep'):
                    for _ in range(2):
                        with self.assertRaises(HTTPError):pipeline.get(url,retry_state=pipeline.retry.RetryAfterCache(other))
                self.assertEqual(request.call_count,2*count)
                self.assertFalse(list(other.glob('retry-after/*.json')))

    def test_retry_receipt_corruption_versions_and_query_identities_cannot_freeze_sources(self):
        cache=pipeline.retry.RetryAfterCache(self.root/'receipt-cache',clock=lambda:1000)
        first='https://operator.example/feed.zip?feed=fixture-first'
        second=first.replace('fixture-first','fixture-second')
        cache.record(first,503,1000,1120)
        cache.check(second)
        self.assertNotEqual(cache.path(first),cache.path(second))
        original=json.loads(cache.path(first).read_text())
        invalid=['not-json','[]','['*1500+']'*1500,json.dumps({**original,'schema':True}),json.dumps({**original,'schema':999}),
                 json.dumps({**original,'url_sha256':'0'*64}),json.dumps({**original,'status':200}),
                 json.dumps({**original,'observed_at':2000}),json.dumps({**original,'not_before':float('inf')}),
                 json.dumps({**original,'not_before':10**400}),
                 json.dumps({**original,'rollback_anchor':2000}),json.dumps({**original,'extra':'fixture-secret'}),
                 'x'*(pipeline.retry.MAX_RECEIPT_BYTES+1)]
        for value in invalid:
            with self.subTest(value=value[:40]):
                cache.path(first).write_text(value)
                cache.check(first)
                self.assertFalse(cache.path(first).exists())
        self.assertEqual(cache.metrics['invalid_receipts'],len(invalid))
        # Compiler/source-policy implementation signatures are not endpoint
        # identities: an upgrade must not erase a known provider deadline.
        cache.write(first,original)
        with patch.object(pipeline,'file_hash',return_value='new-compiler-version'):
            with self.assertRaises(pipeline.retry.RetryAfterDeferred):cache.check(first)

    def test_retry_receipt_reads_are_byte_bounded_and_io_errors_are_distinct(self):
        url='https://operator.example/feed.zip'
        state=pipeline.retry.RetryAfterCache(self.root/'bounded-retry',clock=lambda:1000)
        state.record(url,503,1000,1120)
        # The on-disk stat is small; bytes available when opened can be larger.
        # An unbounded read or a stat-only guard must fail this sensitivity test.
        sizes=[]
        class LimitedRead(io.BytesIO):
            def read(self,size=-1):
                sizes.append(size)
                self_size=pipeline.retry.MAX_RECEIPT_BYTES+1
                if size != self_size:
                    raise AssertionError('Receipt read must enforce its byte limit')
                return super().read(size)
        stream=LimitedRead(b'x'*(pipeline.retry.MAX_RECEIPT_BYTES+100))
        with patch.object(Path,'open',return_value=stream):state.check(url)
        self.assertEqual(sizes,[pipeline.retry.MAX_RECEIPT_BYTES+1])
        self.assertTrue(stream.closed)
        self.assertEqual(state.metrics['invalid_receipts'],1)
        self.assertFalse(state.path(url).exists())
        state.record(url,503,1000,1120)
        with patch.object(Path,'open',side_effect=PermissionError('fixture I/O failure')):
            with self.assertRaises(PermissionError):state.check(url)
        self.assertEqual(state.metrics['invalid_receipts'],1,'I/O errors are not corrupt receipt content')
        self.assertTrue(state.path(url).exists())

    def test_retry_clock_rollback_reanchors_conservatively_and_recovers(self):
        url='https://operator.example/feed.zip';clock=[1000]
        cache=pipeline.retry.RetryAfterCache(self.root/'rollback',clock=lambda:clock[0])
        cache.record(url,503,1000,1120)
        clock[0]=100
        with self.assertRaises(pipeline.retry.RetryAfterDeferred) as caught:cache.check(url)
        self.assertEqual(caught.exception.not_before,220)
        clock[0]=219
        # A new process must retain the anchor, not restart the full delay.
        restored=pipeline.retry.RetryAfterCache(self.root/'rollback',clock=lambda:clock[0])
        with self.assertRaises(pipeline.retry.RetryAfterDeferred):restored.check(url)
        clock[0]=220;restored.check(url);self.assertFalse(cache.path(url).exists())
        cache.record(url,503,1000,1120);clock[0]=100
        with self.assertRaises(pipeline.retry.RetryAfterDeferred):cache.check(url)
        clock[0]=1010
        with self.assertRaises(pipeline.retry.RetryAfterDeferred) as caught:cache.check(url)
        self.assertEqual(caught.exception.not_before,1120,'clock recovery must preserve the original absolute deadline')
        clock[0]=1120;cache.check(url)
        cache.record(url,503,1000,1120);clock[0]=float('nan')
        with self.assertRaisesRegex(ValueError,'clock'):cache.check(url)
        # Even a consistent but far-future observation cannot silently freeze
        # this clock until that date. It conservatively waits the full duration.
        cache.record(url,503,10**12,10**12+120);clock[0]=1000
        with self.assertRaises(pipeline.retry.RetryAfterDeferred) as caught:cache.check(url)
        self.assertEqual(caught.exception.not_before,1120)
        clock[0]=1120;cache.check(url);self.assertFalse(cache.path(url).exists())
        # A small rollback can conservatively wait longer as the clock crosses
        # the original observation; it must still expire at the original bound.
        cache.record(url,503,1000,1120);clock[0]=990
        with self.assertRaises(pipeline.retry.RetryAfterDeferred) as caught:cache.check(url)
        self.assertEqual(caught.exception.not_before,1110)
        clock[0]=1110
        with self.assertRaises(pipeline.retry.RetryAfterDeferred) as caught:cache.check(url)
        self.assertEqual(caught.exception.not_before,1120)
        clock[0]=1120;cache.check(url);self.assertFalse(cache.path(url).exists())

    def test_retry_after_short_dates_with_cache_wait_exactly_and_clear_on_success(self):
        from email.utils import formatdate
        from urllib.error import HTTPError
        clock=[1791536400.0];deadline=clock[0]+5;calls=[]
        state=pipeline.retry.RetryAfterCache(self.root/'short-retry',clock=lambda:clock[0])
        def response(request,**kwargs):
            calls.append(clock[0])
            if len(calls)==1:
                raise HTTPError(request.full_url,503,'Unavailable',{'Retry-After':formatdate(deadline,usegmt=True)},io.BytesIO())
            return io.BytesIO(b'ok')
        with patch.object(pipeline,'urlopen',side_effect=response), \
             patch.object(pipeline.time,'time',side_effect=lambda:clock[0]), \
             patch.object(pipeline.time,'sleep',side_effect=lambda delay:clock.__setitem__(0,clock[0]+delay)):
            with pipeline.get('https://operator.example/feed.zip',retry_state=state) as result:
                self.assertEqual(result.read(),b'ok')
        self.assertEqual(calls,[deadline-5,deadline])
        self.assertFalse(list(state.directory.glob('*.json')))

    def test_unrepresentable_retry_after_is_reported_without_shortening_or_retries(self):
        from urllib.error import HTTPError
        for hint,error_type in [('9'*400,HTTPError),('9'*5000,HTTPError)]:
            with self.subTest(digits=len(hint)):
                state=pipeline.retry.RetryAfterCache(self.root/('huge-hint-'+str(len(hint))))
                response=HTTPError('https://operator.example/feed.zip',503,'Failure',
                                   {'Retry-After':hint},io.BytesIO())
                with patch.object(pipeline,'urlopen',side_effect=response) as request, \
                     patch.object(pipeline.time,'sleep') as sleep:
                    with self.assertRaises(error_type):
                        pipeline.get(response.url,retry_state=state)
                response.close()
                request.assert_called_once();sleep.assert_not_called()
                self.assertEqual(state.metrics['unpersistable_hints'],1)
                self.assertFalse(list(state.directory.glob('*.json')))

    def test_retry_cache_io_failures_close_transport_resources(self):
        from urllib.error import HTTPError
        url='https://operator.example/feed.zip';state=pipeline.retry.RetryAfterCache(self.root/'io-retry')
        stream=io.BytesIO();error=HTTPError(url,503,'Unavailable',{'Retry-After':'120'},stream)
        with patch.object(pipeline,'urlopen',side_effect=error) as request, \
             patch.object(state,'record',side_effect=OSError('fixture write failure')):
            with self.assertRaises(OSError):pipeline.get(url,retry_state=state)
        self.assertTrue(stream.closed);request.assert_called_once()
        response=io.BytesIO(b'ok')
        with patch.object(pipeline,'urlopen',return_value=response), \
             patch.object(state,'clear',side_effect=OSError('fixture clear failure')):
            with self.assertRaises(OSError):pipeline.get(url,retry_state=state)
        self.assertTrue(response.closed)

    def test_retry_receipts_cannot_override_source_policy_or_signed_access_holds(self):
        from contextlib import redirect_stdout
        state=pipeline.retry.RetryAfterCache(self.root/'held-retry')
        rows=[]
        for ident in ['3146','3147']:
            url='https://fixture.blob.core.windows.net/'+ident+'.zip?sv=fixture-version&se=fixture-expiry&sp=rl&sr=c&sig=fixture-signature'
            state.record(url,503,1000,2000)
            with patch.object(pipeline,'urlopen') as request:
                with self.assertRaises(pipeline.UnsafeSourceURL):pipeline.get(url,retry_state=state)
            request.assert_not_called()
            rows.append({'filename':'mdb_mdb-'+ident+'.gtfs.zip','delivery':'direct','country_code':'NZ','source':url})
        catalogue=self.root/'held.json';catalogue.write_text(json.dumps(rows))
        argv=['frequency','--catalogue',str(catalogue),'--cache',str(self.root/'held-retry'),
              '--output',str(self.root/'held-out'),'--date','2026-10-05']
        with patch.object(sys,'argv',argv), patch.object(pipeline,'compile_entry_isolated') as compile_entry, redirect_stdout(io.StringIO()):
            pipeline.main()
        compile_entry.assert_not_called()
        records=json.loads((self.root/'held-out/inventory-0.json').read_text())['entries']
        self.assertEqual(len(records),2)
        self.assertTrue(all(r['status']=='retry_pending' and r['reason_code']=='source_access_review' for r in records))
        ordinary='https://operator.example/feed.zip';state.record(ordinary,503,1000,2000)
        def denied(url):raise pipeline.SourcePolicyError('fixture policy exclusion')
        with patch.object(pipeline,'urlopen') as request:
            with self.assertRaises(pipeline.SourcePolicyError):pipeline.get(ordinary,policy=denied,retry_state=state)
        request.assert_not_called()

    def test_rejected_reference_identifies_exact_zip_and_limit_in_retry_inventory(self):
        from contextlib import redirect_stdout
        import time
        raw = self.archive()
        url, held = self.server(raw)
        cache = self.root/'calendar-cache'
        cache.mkdir()
        row = {'filename':'ca_calendar.gtfs.zip', 'delivery':'direct', 'country_code':'CA', 'source':url}
        entry = pipeline.discover([row], {})[0]
        output = self.root/'calendar-out'
        with self.assertRaisesRegex(ValueError, 'calendar horizon') as caught:
            pipeline.compile_entry(entry, cache, output, '2027-01-04', None, 1_000_000, pipeline.PROFILES)
        self.assertGreater(len(held['requests']), 0)
        diagnostic = pipeline.redacted_diagnostic(f'ValueError: {caught.exception}')
        self.assertNotIn(url, diagnostic)
        self.assertIn('source_sha256='+pipeline.hashlib.sha256(raw).hexdigest(), diagnostic)
        self.assertIn('selected=2027-01-04', diagnostic)
        self.assertIn('feed_end=20261231', diagnostic)
        self.assertIn('rail_end=20261231', diagnostic)
        self.assertIn('max_spill_days=0', diagnostic)
        self.assertLess(len(diagnostic), 400)
        catalogue = self.root/'calendar-catalogue.json'
        catalogue.write_text(json.dumps([row]))
        argv = ['frequency', '--catalogue', str(catalogue), '--cache', str(cache),
                '--output', str(output), '--date', '2027-01-04']
        requests = len(held['requests'])
        # Reopen the validated ZIP in a real child. The recorded pause
        # prevents any new requests and the same bytes must be identified.
        now = time.time()
        pipeline.retry.RetryAfterCache(cache).record(url, 503, now, now+3600)
        with patch.object(sys, 'argv', argv), redirect_stdout(io.StringIO()):
            pipeline.main()
        self.assertEqual(len(held['requests']), requests)
        result = json.loads((output/'inventory-0.json').read_text())['entries'][0]
        self.assertEqual((result['status'], result['reason_code'], result['failure_stage']),
                         ('retry_pending', 'calendar_horizon', 'calendar'))
        self.assertTrue(result['retry_eligible'])
        self.assertIn(diagnostic, result['reason'])
        self.assertNotIn('output', result)
        self.assertNotIn('sha256', result)

    def test_retry_pause_allows_compiler_fixes_from_valid_cache_without_refresh(self):
        url,held=self.server(self.archive());cache,output=self.root/'cached-retry',self.root/'cached-out';cache.mkdir()
        entry=pipeline.discover([{'filename':'ca_retry.gtfs.zip','delivery':'direct','country_code':'CA','source':url}],{})[0]
        first=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(first['acquisition_metrics']['http_requests'],len(held['requests']))
        clock=[1791536400.0];held['retry_after']='120'
        with patch.object(pipeline.time,'time',side_effect=lambda:clock[0]):
            paused=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
            self.assertTrue(paused['source']['offline_cached'])
            count=len(held['requests'])
            with gzip.open(output/paused['output'], 'rt') as source:
                baseline = json.load(source)
            with patch.object(pipeline,'file_hash',return_value='new-compiler-signature'), \
                 patch.object(pipeline.compiler,'compile_feed',wraps=pipeline.compiler.compile_feed) as compile_feed:
                again=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
            self.assertEqual([call.kwargs.get('geometry') for call in compile_feed.call_args_list],[True],
                             'the geometry pass now computes both outputs from the same validated calls')
            with gzip.open(output/again['output'], 'rt') as source:
                rebuilt = json.load(source)
            self.assertNotEqual(rebuilt['source']['input_signature'], baseline['source']['input_signature'])
            self.assertGreater(again['unmapped_segments'], 0)
            self.assertEqual(again['unmapped_segments'], first['unmapped_segments'])
            self.assertEqual(list(pipeline.compiler.unmapped_rows(rebuilt)), list(pipeline.compiler.unmapped_rows(baseline)))
            self.assertEqual(rebuilt['unmapped_stops'], baseline['unmapped_stops'])
            self.assertEqual(len(held['requests']),count)
            self.assertEqual(again['status'],'compiled')
            self.assertEqual(again['source']['checked'],first['source']['checked'])
            self.assertEqual(again['source']['retrieved'],first['source']['retrieved'])
            self.assertEqual(again['acquisition_metrics'].get('http_requests',0),0)
            self.assertEqual(again['acquisition_metrics']['offline_archive_uses'],1)
            self.assertGreater(again['acquisition_metrics']['deferred_requests'],0)
            clock[0]+=120;held.pop('retry_after')
            restored=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
            self.assertFalse(restored['source']['offline_cached'])
            self.assertEqual(restored['acquisition_metrics']['http_requests'],1)
            self.assertEqual(restored['acquisition_metrics']['conditional_not_modified'],1)

    def test_retry_pause_still_tries_alternates_and_reports_retriable_inventory(self):
        from contextlib import redirect_stdout
        blocked,held=self.server(self.archive());held['retry_after']='120'
        good,_=self.server(self.archive());cache=self.root/'alternate-retry';cache.mkdir()
        entry=pipeline.discover([{'filename':'ca_retry.gtfs.zip','country_code':'CA','source':good}],{})[0]
        entry['processed_url']=blocked
        first=pipeline.compile_entry(entry,cache,self.root/'alt-out','2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(first['status'],'compiled')
        count=len(held['requests'])
        direct=pipeline.discover([{'filename':'ca_direct.gtfs.zip','country_code':'CA','delivery':'direct','source':blocked}],{})[0]
        with self.assertRaises(pipeline.SourceRetrievalError) as caught:
            pipeline.compile_entry(direct,cache,self.root/'direct-out','2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(len(held['requests']),count)
        self.assertEqual(pipeline.classify_failure(caught.exception),('source_retry_after','retrieval'))
        catalogue=self.root/'retry-inventory.json';catalogue.write_text(json.dumps([direct['catalogue']]))
        argv=['frequency','--catalogue',str(catalogue),'--cache',str(cache),'--output',str(self.root/'inventory-out'),'--date','2026-10-05']
        with patch.object(sys,'argv',argv), patch.object(pipeline,'compile_entry_isolated',side_effect=caught.exception), redirect_stdout(io.StringIO()):
            pipeline.main()
        result=json.loads((self.root/'inventory-out/inventory-0.json').read_text())['entries'][0]
        self.assertEqual(result['status'],'retry_pending');self.assertTrue(result['retry_eligible'])
        self.assertEqual(result['reason_code'],'source_retry_after')
        self.assertGreater(result['acquisition_metrics']['deferred_requests'],0)

    def test_retry_receipt_and_metrics_survive_real_compile_children(self):
        import time
        cache=self.root/'child-retry';url='https://operator.example/feed.zip?selector=fixture-child-value'
        entry=pipeline.discover([{'filename':'ca_child.gtfs.zip','delivery':'direct',
                                 'country_code':'CA','source':url}],{})[0]
        state=pipeline.retry.RetryAfterCache(cache)
        start=time.time();state.record(url,503,start,start+3600)
        for _ in range(2):
            # These real child processes share only files, not mocks or state.
            # The receipt must prevent even DNS/HTTP acquisition of the source.
            with self.assertRaises(pipeline.SourceRetrievalError) as caught:
                pipeline.compile_entry_isolated(entry,cache,self.root/'child-out',
                                                '2026-10-05',None,1_000_000,pipeline.PROFILES)
            error=caught.exception
            self.assertEqual(pipeline.classify_failure(error),('source_retry_after','retrieval'))
            self.assertEqual(error.acquisition_metrics,{'deferred_requests':1})
            self.assertNotIn('fixture-child-value',json.dumps(error.attempts))
            self.assertNotIn('fixture-child-value',str(error))
            self.assertEqual(error.attempts[0]['retry_after_not_before'],start+3600)
            self.assertTrue(state.path(url).exists())

    def test_retry_receipts_cover_range_full_download_and_redirect_targets(self):
        from urllib.error import HTTPError
        for operation in ['table','download']:
            with self.subTest(operation=operation):
                url,held=self.server(self.archive());cache=self.root/('range-retry-'+operation)
                state=pipeline.retry.RetryAfterCache(cache)
                remote=pipeline.RemoteZip(url,1_000_000,retry_state=state)
                held['retry_after']='120'
                with self.assertRaises(HTTPError):
                    remote.table('routes.txt') if operation=='table' else remote.download()
                count=len(held['requests'])
                with self.assertRaises(pipeline.retry.RetryAfterDeferred):
                    pipeline.RemoteZip(url,1_000_000,retry_state=pipeline.retry.RetryAfterCache(cache))
                self.assertEqual(len(held['requests']),count)
        target,target_state=self.server(self.archive());target_state['retry_after']='120'
        original,original_state=self.server(self.archive());original_state['redirect']=target
        cache=self.root/'redirect-retry'
        with self.assertRaises(HTTPError):pipeline.get(original,retry_state=pipeline.retry.RetryAfterCache(cache))
        counts=(len(original_state['requests']),len(target_state['requests']))
        with self.assertRaises(pipeline.retry.RetryAfterDeferred):
            pipeline.get(original,retry_state=pipeline.retry.RetryAfterCache(cache))
        self.assertEqual((len(original_state['requests']),len(target_state['requests'])),counts)
        # An unseen redirect source can be contacted, but its held target cannot.
        alias,alias_state=self.server(self.archive());alias_state['redirect']=target
        with self.assertRaises(pipeline.retry.RetryAfterDeferred):
            pipeline.get(alias,retry_state=pipeline.retry.RetryAfterCache(cache))
        self.assertEqual(len(alias_state['requests']),1)
        self.assertEqual(len(target_state['requests']),counts[1])
        with self.assertRaises(pipeline.retry.RetryAfterDeferred):
            pipeline.get(alias,retry_state=pipeline.retry.RetryAfterCache(cache))
        self.assertEqual(len(alias_state['requests']),1,'the newly learned redirect alias also retains its deadline')

    def test_cross_border_source_decisions_are_independent_of_geography(self):
        for code in ['CN', 'RU', 'IR', 'KP', 'JP']:
            for delivery in ['direct', 'processed']:
                for field in ['country', 'source', 'publisher']:
                    with self.subTest(code=code, delivery=delivery, field=field):
                        suffix = code.lower()
                        row = {'filename': 'cross-border.gtfs.zip', 'country_code': 'DE',
                               'delivery': delivery, 'source': 'https://rail.example/line.zip',
                               'publisher': {'url': 'https://info.example/'}}
                        if field == 'country':
                            row['country_code'] = code
                        elif field == 'source':
                            row['source'] = f'https://rail.example.{suffix}/line.zip'
                        else:
                            row['publisher'] = {'url': f'https://info.example.{suffix}/'}
                        source = row['source']
                        for licence in [{}, {'spdx_license_identifier': 'CC-BY-4.0'}]:
                            entry, = pipeline.discover([{**row, **licence}], {})
                            self.assertEqual(entry['status'], 'pending')
                            urls = [source] if delivery == 'direct' else [pipeline.PROCESSED+row['filename'], source]
                            self.assertEqual(pipeline.source_candidates(entry), urls)
                        rules = {'sources': {'alias.gtfs.zip': {'expected_source': source,
                            'license_url': 'https://rail.example/terms', 'prohibit_frequency_use': True}}}
                        denied, = pipeline.discover([row], rules)
                        self.assertEqual(denied['reason_code'], 'source_terms_prohibit_derived_use')
                        self.assertEqual(pipeline.source_candidates(denied), [])
                        held = {**row, 'lineage': [{'source': 'https://fixture.blob.core.windows.net/feed.zip'
                                        '?sv=test&se=test&sp=rl&sr=c&sig=fixture'}]}
                        paused, = pipeline.discover([held], {})
                        self.assertEqual(paused['reason_code'], 'source_access_review')
                        self.assertEqual(pipeline.source_candidates(paused), [])

    def test_discovery_covers_non_latin_names_and_licences_without_city_choices(self):
        countries=['DE','JP','BR','EG','NZ','CA','CN','RU','IR','KP']
        rows=[{'filename':c.lower()+'_鉄道.gtfs.zip','source':'https://example.org/'+c+'.zip','country_code':c,'spdx_license_identifier':'CC-BY-4.0'} for c in countries]
        rows.append({'filename':'unknown.gtfs.zip','source':'https://example.org/u.zip','country_code':'US'})
        result=pipeline.discover(rows,{})
        self.assertEqual(len(result),len(rows))
        self.assertEqual({r['country'] for r in result if r['status']=='pending'},set(countries)|{'US'})
        self.assertEqual(len({r['id'] for r in result}),len(rows))
        self.assertTrue(all('/' not in r['id'] for r in result))
        us = next(r for r in result if r['country']=='US')
        self.assertEqual(us['status'], 'pending', 'absence of licence metadata is not a prohibition')
        self.assertEqual(us['terms']['state'], 'not_provided')

    def test_source_terms_eligibility_missing_url_only_permitted_denied_and_conflict(self):
        root={'country_code':'BE','source':'https://example.org/feed.zip'}
        cases=[
            ('missing', {}, 'pending', 'not_provided'),
            ('url-only', {'license_url':'https://example.org/terms'}, 'pending', 'linked'),
            ('unknown-spdx', {'spdx_license_identifier':'LicenseRef-New-Operator'}, 'pending', 'identified'),
            ('permitted', {'spdx_license_identifier':'CC-BY-4.0'}, 'pending', 'identified'),
            ('no-derivatives', {'spdx_license_identifier':'CC-BY-ND-4.0'}, 'pending', 'identified'),
            ('derivative-dataset-forbidden', {'create_derived_product':False}, 'pending', 'not_provided'),
            ('noncommercial-unresolved', {'spdx_license_identifier':'CC-BY-NC-4.0'}, 'pending', 'identified')
        ]
        rows=[{**root, **fields, 'filename': name+'.gtfs.zip'} for name,fields,_,_ in cases]
        output={x['id']:x for x in pipeline.discover(rows,{})}
        for name,_,status,rights_state in cases:
            with self.subTest(case=name):
                self.assertEqual(output[name]['status'],status)
                self.assertEqual(output[name]['terms']['state'],rights_state)
        self.assertEqual(output['url-only']['terms']['terms_urls'],['https://example.org/terms'])
        self.assertEqual(output['no-derivatives']['reason_code'],'')
        self.assertFalse(output['no-derivatives']['terms']['prohibitions'])
        # An explicit, source-bound reviewed term can prohibit; another URL cannot
        # accidentally inherit it through a shared filename.
        rule={'sources':{'permitted.gtfs.zip':{
            'expected_source':'https://example.org/feed.zip',
            'license_url':'https://example.org/reviewed-terms',
            'prohibit_frequency_use':True}}}
        result=pipeline.discover([rows[3]],rule)[0]
        self.assertEqual(result['status'],'excluded')
        self.assertIn('end-user timetable-frequency use',result['reason'])
        other=pipeline.discover([{**rows[3],'source':'https://another.example/feed.zip'}],rule)[0]
        self.assertEqual(other['status'],'pending')
        # Catalogue conflicts are visible, not interpreted as a permission
        # ban when neither one actually prohibits the derived-frequency use.
        conflicting={**root,'filename':'conflict.gtfs.zip','rights_evidence':[
            {'origin':'a','spdx':'CC-BY-4.0'},
            {'origin':'b','spdx':'CC0-1.0'}]}
        outcome=pipeline.discover([conflicting],{})[0]
        self.assertEqual(outcome['status'],'pending')
        self.assertTrue(outcome['terms']['conflicting_spdx'])

    def test_missing_direct_url_is_processing_failure_not_licence_exclusion(self):
        feed={'filename':'mdb_123.gtfs.zip','delivery':'direct','country_code':'CA',
              'human_name':'Missing download','source':'','rights_evidence':[]}
        item=pipeline.discover([feed],{})[0]
        self.assertEqual(item['status'],'retry_pending')
        self.assertTrue(item['retry_eligible'])
        self.assertEqual(item['reason_code'],'missing_source_url')

    def test_signed_access_records_remain_pending_and_never_become_acquisition_candidates(self):
        signed='https://fixture.blob.core.windows.net/feed.zip?sv=fixture-version&se=fixture-expiry&sp=rl&sr=c&sig=fixture-signature'
        rows=[{'filename':'nz_signed.gtfs.zip','source':signed,'country_code':'NZ','delivery':'direct'},
              {'filename':'nz_public.gtfs.zip','source':'https://operator.example/feed.zip?rid=public-selector','country_code':'NZ','delivery':'direct'}]
        discovered=pipeline.discover(rows,{})
        signed_entry=next(item for item in discovered if item['id']=='nz_signed')
        self.assertEqual(signed_entry['status'],'retry_pending')
        self.assertEqual(signed_entry['reason_code'],'source_access_review')
        self.assertTrue(signed_entry['retry_eligible'])
        self.assertFalse(signed_entry['terms']['prohibitions'])
        self.assertEqual(pipeline.source_candidates(signed_entry),[])
        self.assertEqual(pipeline.source_candidates({'catalogue':rows[0],'processed_url':signed}),[],'legacy raw catalogue cannot bypass the acquisition pause')
        public_entry=next(item for item in discovered if item['id']=='nz_public')
        self.assertEqual(public_entry['status'],'pending')
        self.assertEqual(pipeline.source_candidates(public_entry),[rows[1]['source']])
        with patch.object(pipeline,'resolve_public_addresses') as resolve:
            with self.assertRaises(pipeline.UnsafeSourceURL):pipeline.get(signed)
        resolve.assert_not_called()
        self.assertNotIn('fixture-signature',json.dumps(discovered))

    def test_untrusted_audit_hash_and_long_query_cannot_unpause_source_access(self):
        sources=['https://fixture-user:fixture-password@operator.example/feed',
            'https://fixture.blob.core.windows.net/feed?sig=fixture-signature&sv=x&se=y&sp=r&sr=b&'+'&'.join('p'+str(i)+'=v' for i in range(130))]
        for source in sources:
            entry=pipeline.discover([{'filename':'test.gtfs.zip','source':source,'source_sha256':'a'*64,
                                      'country_code':'NZ','delivery':'direct','lineage':None,'access_review':[None]}],{})[0]
            self.assertEqual(entry['status'],'retry_pending')
            self.assertEqual(entry['reason_code'],'source_access_review')
            self.assertEqual(pipeline.source_candidates(entry),[])
            with self.assertRaises(pipeline.UnsafeSourceURL):pipeline.parse_acquisition_url(source)
        invalid=pipeline.discover([{'filename':'bad.gtfs.zip','source':{},'lineage':3,'delivery':'direct'}, {'filename':None}],{})
        self.assertEqual(len(invalid),1)
        self.assertEqual(invalid[0]['reason_code'],'missing_source_url')

    def test_source_failure_evidence_redacts_credentials_query_values_and_fragments(self):
        from urllib.error import HTTPError
        from urllib.parse import parse_qsl,urlparse
        target='https://fixture-user:fixture-password@operator.example/feed.zip?api_key=fixture-key&mode=fixture-mode#fixture-fragment'
        error=HTTPError(target,503,'Failure echoed '+target,{},io.BytesIO())
        attempt=pipeline.source_attempt(target,error)
        url=urlparse(attempt['url'])
        self.assertEqual(url.hostname,'operator.example')
        self.assertEqual(url.path,'/feed.zip')
        self.assertIsNone(url.username)
        self.assertEqual(parse_qsl(url.query),[('api_key','[redacted]'),('mode','[redacted]')])
        self.assertEqual(url.fragment,'')
        failure=pipeline.SourceRetrievalError([attempt],unsafe_urls=[target])
        evidence=json.dumps(failure.attempts)+str(failure)
        for value in ['fixture-user','fixture-password','fixture-key','fixture-mode','fixture-fragment']:
            self.assertNotIn(value,evidence)
        self.assertEqual(failure._unsafe_urls,{target},'raw identity stays in memory only for cache rejection')
        self.assertEqual(attempt['message'],'HTTP 503')

    def test_redacted_query_urls_keep_distinct_cache_identities_and_migrate_legacy_metadata(self):
        base,held=self.server(self.archive())
        first_url,second_url=base+'?feed=fixture-first',base+'?feed=fixture-second'
        cache,output=self.root/'query-cache',self.root/'query-output';cache.mkdir()
        def entry(url):
            value=pipeline.discover([{'filename':'ca_query.gtfs.zip','source':url,
                                     'country_code':'CA','delivery':'direct'}],{})[0]
            return value
        result=pipeline.compile_entry(entry(first_url),cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(result['status'],'compiled')
        meta_path=cache/'ca_query.meta.json';meta=json.loads(meta_path.read_text())
        self.assertNotIn('fixture-first',meta_path.read_text())
        self.assertEqual(meta['download_url_sha256'],pipeline.source_url_fingerprint(first_url))
        self.assertEqual(pipeline.redacted_source_url(first_url),pipeline.redacted_source_url(second_url))
        self.assertNotEqual(pipeline.source_url_fingerprint(first_url),pipeline.source_url_fingerprint(second_url))
        self.assertTrue(pipeline.valid_cached_archive(cache/'ca_query.zip',meta,[first_url]))
        self.assertFalse(pipeline.valid_cached_archive(cache/'ca_query.zip',meta,[second_url]))
        # Legacy private cache identity is accepted only against the same full
        # current URL, and rewritten without its query value after revalidation.
        meta['download_url']=first_url;meta.pop('download_url_sha256');meta_path.write_text(json.dumps(meta))
        same=pipeline.compile_entry(entry(first_url),cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(same['status'],'compiled')
        self.assertNotIn('fixture-first',meta_path.read_text())
        self.assertEqual(same['source']['download_url_sha256'],pipeline.source_url_fingerprint(first_url))
        # A different query with the same path must not reuse the old validator.
        before=len(held['conditional_requests']);held['data']=self.archive(rail=False)
        changed=pipeline.compile_entry(entry(second_url),cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(changed['status'],'no_rail')
        self.assertTrue(all(value==(None,None) for value in held['conditional_requests'][before:]))
        self.assertEqual(json.loads(meta_path.read_text())['download_url_sha256'],pipeline.source_url_fingerprint(second_url))

    def test_compiled_shard_and_diagnostic_metadata_excludes_synthetic_url_values(self):
        from contextlib import redirect_stdout
        from urllib.parse import quote
        target='https://fixture-user:fixture-password@operator.example/feed.zip?api_key=fixture-key#fixture-fragment'
        other=target.replace('fixture-key','fixture-other')
        raw={'source':target,'lineage':[{'source':other}], 'urls':[target,other],
             'error':'Failure at '+quote(target,safe=''),target:'first',other:'second'}
        redacted=pipeline.published_metadata(raw)
        self.assertEqual(redacted['source_sha256'],pipeline.source_url_fingerprint(target))
        self.assertEqual(redacted['lineage'][0]['source_sha256'],pipeline.source_url_fingerprint(other))
        self.assertEqual(redacted['urls_sha256'],[pipeline.source_url_fingerprint(target),pipeline.source_url_fingerprint(other)])
        self.assertEqual(pipeline.published_metadata(redacted),redacted)
        self.assertEqual(raw['source'],target,'diagnostic copy does not mutate operational input')
        self.assertEqual(len(redacted),len(raw)+3,'distinct URL keys and explicit publication alias rejection are preserved')
        self.assertIs(redacted['publication_alias_eligible'], False)
        identity='https://ids.example/route?variant=synthetic-route-id'
        metadata_feed=self.root/'metadata.json.gz'
        pipeline.write_feed(metadata_feed,{'source':raw,'agencies':[{'agency_id':identity,'agency_url':target}],
                            'routes':[{'route_id':identity,'route_url':target}],
                            'segments':[{'route_id':identity}]})
        metadata=json.loads(gzip.decompress(metadata_feed.read_bytes()))
        self.assertEqual(metadata['routes'][0]['route_id'],identity,'matching IDs are not display URL metadata')
        self.assertEqual(metadata['agencies'][0]['agency_id'],identity)
        self.assertEqual(metadata['segments'][0]['route_id'],identity)
        self.assertEqual(metadata['routes'][0]['route_url_sha256'],pipeline.source_url_fingerprint(target))
        base,_=self.server(self.archive())
        source=base+'?feed=fixture-download'
        row={'filename':'ca_diagnostic.gtfs.zip','source':source,'country_code':'CA','delivery':'direct',
             'lineage':[{'source':target.replace('fixture-user:fixture-password@','')}], 'publisher':{'url':target}}
        entry=pipeline.discover([row],{})[0]
        cache,output=self.root/'diagnostic-cache',self.root/'diagnostic-output';cache.mkdir()
        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        compiled=gzip.decompress((output/'feeds/ca_diagnostic.json.gz').read_bytes()).decode()
        catalogue=self.root/'diagnostic-catalogue.json';catalogue.write_text(json.dumps([row]))
        logs=io.StringIO()
        argv=['global-service-frequency.py','--catalogue',str(catalogue),'--cache',str(cache),
              '--output',str(output),'--date','2026-10-05']
        with patch.object(sys,'argv',argv),patch.object(pipeline,'compile_entry_isolated',return_value=result),redirect_stdout(logs):
            pipeline.main()
        shard=(output/'inventory-0.json').read_text()
        evidence=compiled+shard+logs.getvalue()+json.dumps(redacted)
        for value in ['fixture-user','fixture-password','fixture-key','fixture-other','fixture-fragment','fixture-download']:
            self.assertNotIn(value,evidence)
        self.assertEqual(json.loads(shard)['entries'][0]['catalogue']['source_sha256'],pipeline.source_url_fingerprint(source))
        self.assertIn('fixture-download',catalogue.read_text(),'operational pinned catalogue retains its retrieval input')

    def test_exact_source_prohibition_covers_catalogue_alias_and_its_processed_copy(self):
        rules={'sources':{'original.gtfs.zip':{
            'expected_source':'https://reviewed.example/rail.zip',
            'prohibit_frequency_use':True,'license_url':'https://reviewed.example/terms'}}}
        for source in ['https://reviewed.example/rail.zip',
                       'https://REVIEWED.example:443/rail.zip#catalogue-fragment']:
            with self.subTest(source=source):
                entry=pipeline.discover([{'filename':'new-alias.gtfs.zip',
                                         'source':source,'country_code':'CA'}],rules)[0]
                self.assertEqual(entry['status'],'excluded')
                self.assertEqual(entry['reason_code'],'source_terms_prohibit_derived_use')
                self.assertEqual(pipeline.source_candidates(entry),[])
        other=pipeline.discover([{'filename':'new-alias.gtfs.zip',
                                  'source':'https://reviewed.example/different.zip','country_code':'CA'}],rules)[0]
        self.assertEqual(other['status'],'pending')
        self.assertEqual(len(pipeline.source_candidates(other)),2)

    def test_processing_failures_keep_distinct_codes_and_stages(self):
        observed = [
            (RuntimeError('HTTPError: HTTP Error 404: Not Found'), 'source_http_404', 'retrieval'),
            (RuntimeError('HTTPError: HTTP Error 403: Forbidden'), 'source_access_denied', 'retrieval'),
            (RuntimeError('ValueError: GTFS table stop_times.txt exceeds row budget'), 'table_row_limit', 'parsing'),
            (RuntimeError('ValueError: GTFS table stop_times.txt exceeds expanded byte budget'), 'byte_limit', 'parsing'),
            (RuntimeError('MemoryError: '), 'memory_limit', 'resources'),
            (RuntimeError('ValueError: Selected date is beyond the declared service calendar horizon'),
             'calendar_horizon', 'calendar'),
            (RuntimeError("ValueError: Selected date is outside the feed's validity (beyond the service calendar horizon)"),
             'calendar_horizon', 'calendar'),
            (ValueError('No retained rail service calendar horizon'), 'calendar_unavailable', 'calendar'),
            (RuntimeError('ValueError: Trip references an absent service calendar'), 'calendar_unavailable', 'calendar'),
            (RuntimeError('ValueError: No service calendar'), 'calendar_unavailable', 'calendar'),
            (RuntimeError('ValueError: Selected date is before every retained rail service calendar start'),
             'calendar_horizon', 'calendar'),
            (ValueError('Malformed route reference'), 'compile_error', 'compilation'),
        ]
        for exception, code, stage in observed:
            with self.subTest(code=code, exception=str(exception)):
                self.assertEqual(pipeline.classify_failure(exception), (code, stage))

    def test_processed_404_recovers_from_original_without_excluding_rail(self):
        original, held = self.server(self.archive())
        row={'filename':'jp_rail.gtfs.zip','source':original,'country_code':'JP',
             'spdx_license_identifier':'CC-BY-ND-4.0',
             'lineage':[{'catalogue':'transitous-feeds','source':original}]}
        entry=pipeline.discover([row],{})[0]
        self.assertEqual(entry['status'],'pending')
        processed=entry['processed_url']
        real_get=pipeline.get
        def broken_processed(url, headers=None, **kwargs):
            if url == processed:
                from urllib.error import HTTPError
                raise HTTPError(url, 404, 'Not Found', {}, io.BytesIO())
            return real_get(url,headers, **kwargs)
        cache,output=self.root/'fallback-cache',self.root/'fallback-output'
        cache.mkdir()
        with patch.object(pipeline,'get',side_effect=broken_processed):
            result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(result['status'],'compiled')
        self.assertEqual(result['source']['download_url'],original)
        self.assertEqual(result['source']['recovered_source_errors'][0]['code'],'http_404')
        self.assertTrue(held['requests'], 'the actual original GTFS was downloaded')
        # The successful source is revalidated, not the previously broken proxy.
        with patch.object(pipeline,'get',side_effect=broken_processed):
            same=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(same['status'],'compiled')
        self.assertEqual(same['source']['retrieved'],result['source']['retrieved'])

    def test_malformed_routes_metadata_falls_back_for_whole_and_ranged_archives(self):
        valid=self.archive()
        for ranges in [False,True]:
            for name,table in [('missing-table',None),('missing-column',b'route_id,route_short_name\nr,R\n'),
                               ('missing-value',b'route_id,route_type\nr\n'),
                               ('later-missing-value',b'route_id,route_type\nr,2\ns\n'),
                               ('later-invalid-value',b'route_id,route_type\nr,2\ns,invalid\n'),
                               ('later-missing-id',b'route_id,route_type\nr,2\n,3\n')]:
                with self.subTest(ranges=ranges,malformation=name):
                    data=io.BytesIO()
                    with zipfile.ZipFile(io.BytesIO(valid)) as old,zipfile.ZipFile(data,'w') as archive:
                        for item in old.infolist():
                            if item.filename!='routes.txt':archive.writestr(item,old.read(item.filename))
                        if table is not None:archive.writestr('routes.txt',table)
                    broken,held=self.server(data.getvalue(),ranges=ranges)
                    fallback,_=self.server(valid)
                    entry=pipeline.discover([{'filename':'fallback.gtfs.zip','source':fallback,'country_code':'CA'}],{})[0]
                    entry['processed_url']=broken
                    cache=self.root/f'cache-{ranges}-{name}';cache.mkdir()
                    result=pipeline.compile_entry(entry,cache,self.root/f'output-{ranges}-{name}',
                                                  '2026-10-05',None,1_000_000,pipeline.PROFILES)
                    self.assertEqual(result['status'],'compiled')
                    self.assertEqual(result['source']['download_url_sha256'],pipeline.source_url_fingerprint(fallback))
                    self.assertEqual(result['source']['recovered_source_errors'][0]['code'],'invalid_feed_or_budget')
                    self.assertTrue(held['requests'])
                    direct=pipeline.discover([{'filename':'broken.gtfs.zip','source':broken,'country_code':'CA','delivery':'direct'}],{})[0]
                    with self.assertRaises(pipeline.SourceRetrievalError) as error:
                        pipeline.fetch_alternative(direct,cache/'broken.zip',1_000_000)
                    self.assertEqual(error.exception.attempts[0]['code'],'invalid_feed_or_budget')
                    self.assertFalse((cache/'broken.zip').exists(),'unusable metadata is not a successful no-rail cache')

    def routes_archive(self, table):
        data=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(self.archive())) as old,zipfile.ZipFile(data,'w') as archive:
            for item in old.infolist():
                archive.writestr(item,table if item.filename=='routes.txt' else old.read(item.filename))
        return data.getvalue()

    def test_conditional_malformed_routes_keep_good_cache_and_try_fallback(self):
        malformed=self.routes_archive(b'route_id,route_type\nr,2\ns,invalid\n')
        for fallback_available in [True,False]:
            with self.subTest(fallback_available=fallback_available):
                processed,held=self.server(self.archive())
                original,_=self.server(self.archive())
                entry=pipeline.discover([{'filename':'refresh.gtfs.zip','source':original if fallback_available else processed,
                                         'country_code':'CA'}],{})[0]
                entry['processed_url']=processed
                cache=self.root/f'refresh-{fallback_available}';cache.mkdir()
                output=self.root/f'refresh-output-{fallback_available}'
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
                archive=cache/'refresh.zip';old=archive.read_bytes()
                meta_path=cache/'refresh.meta.json';meta=json.loads(meta_path.read_text())
                yesterday=(pipeline.dt.datetime.now(pipeline.dt.timezone.utc).date()-pipeline.dt.timedelta(days=1)).isoformat()
                meta['retrieved']=meta['checked']=yesterday;meta_path.write_text(json.dumps(meta))
                destination=output/'feeds/refresh.json.gz'
                with gzip.open(destination,'rt') as file:previous=json.load(file)
                previous['source']['retrieved']=previous['source']['checked']=yesterday
                pipeline.write_feed(destination,previous)
                held['data']=malformed;held['etag']='"two"'
                result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
                self.assertEqual(result['status'],'compiled')
                self.assertEqual(archive.read_bytes(),old,'invalid refresh never replaces the last good archive')
                self.assertEqual(result['source']['recovered_source_errors'][0]['code'],'invalid_feed_or_budget')
                if fallback_available:
                    self.assertEqual(result['source']['download_url_sha256'],pipeline.source_url_fingerprint(original))
                    self.assertFalse(result['source']['offline_cached'])
                else:
                    self.assertTrue(result['source']['offline_cached'])
                    self.assertEqual(result['source']['retrieved'],yesterday)
                    self.assertEqual(result['source']['checked'],yesterday)
                    # Once that last valid cache expires the source is still a
                    # retriable failure, never a successful no-rail outcome.
                    meta=json.loads(meta_path.read_text());meta['checked']='2020-01-01'
                    meta_path.write_text(json.dumps(meta))
                    with self.assertRaises(pipeline.SourceRetrievalError) as error:
                        pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
                    self.assertIn('invalid_feed_or_budget',{x['code'] for x in error.exception.attempts})
                    self.assertEqual(archive.read_bytes(),old)

    def test_bad_cached_metadata_on_304_uses_alternative_or_remains_failure(self):
        malformed=self.routes_archive(b'route_id,route_type\nr,2\ns,invalid\n')
        for fallback_available in [True,False]:
            with self.subTest(fallback_available=fallback_available):
                processed,held=self.server(self.archive())
                original,_=self.server(self.archive())
                entry=pipeline.discover([{'filename':'cached.gtfs.zip','source':original if fallback_available else processed,
                                         'country_code':'CA'}],{})[0]
                entry['processed_url']=processed
                cache=self.root/f'cached-{fallback_available}';cache.mkdir()
                output=self.root/f'cached-output-{fallback_available}'
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
                path=cache/'cached.zip';path.write_bytes(malformed)
                meta=json.loads((cache/'cached.meta.json').read_text())
                self.assertFalse(pipeline.valid_cached_archive(path,meta,pipeline.source_candidates(entry)))
                if fallback_available:
                    result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
                    self.assertEqual(result['status'],'compiled')
                    self.assertEqual(result['source']['download_url_sha256'],pipeline.source_url_fingerprint(original))
                    self.assertEqual(result['source']['recovered_source_errors'][0]['code'],'invalid_feed_or_budget')
                else:
                    with self.assertRaises(pipeline.SourceRetrievalError):
                        pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
                    self.assertEqual(json.loads((cache/'cached.meta.json').read_text()),meta)
                self.assertIn(('"one"',None),held['conditional_requests'])

    def test_full_download_routes_are_revalidated_after_range_preflight(self):
        valid=self.archive()
        malformed=self.routes_archive(b'route_id,route_type\nr,2\ns,invalid\n')
        entry=pipeline.discover([{'filename':'revision.gtfs.zip','source':'https://fixture.example/feed.zip',
                                 'country_code':'CA','delivery':'direct'}],{})[0]
        class ChangedRemote:
            etag='"one"';last_modified=None;full=malformed
            def __init__(self,*args,**kwargs):pass
            def table(self,name):
                with zipfile.ZipFile(io.BytesIO(valid)) as archive:return archive.read(name)
            def download(self):return self.full
        path=self.root/'changed.zip'
        with patch.object(pipeline,'RemoteZip',ChangedRemote):
            with self.assertRaises(pipeline.SourceRetrievalError):
                pipeline.fetch_alternative(entry,path,1_000_000)
        self.assertFalse(path.exists())

    def undecodable_archive(self, kind):
        data=bytearray(self.archive())
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            info=archive.getinfo('routes.txt');local=info.header_offset
        central=0
        while True:
            central=data.index(b'PK\x01\x02',central)
            name_len=struct.unpack_from('<H',data,central+28)[0]
            if data[central+46:central+46+name_len]==b'routes.txt':break
            central+=46+name_len
        if kind=='encrypted':
            for offset in [local+6,central+8]:
                flags=struct.unpack_from('<H',data,offset)[0]
                struct.pack_into('<H',data,offset,flags|1)
        elif kind=='unsupported':
            for offset in [local+8,central+10]:struct.pack_into('<H',data,offset,99)
        else:
            name_len,extra_len=struct.unpack_from('<HH',data,local+26)
            data[local+30+name_len+extra_len]=7  # Invalid deflate block type.
        return bytes(data)

    def test_zip_metadata_decode_failures_reach_fallback_without_replacing_cache(self):
        for kind in ['encrypted','unsupported','deflate']:
            malformed=self.undecodable_archive(kind)
            for mode in ['whole','ranged','conditional']:
                with self.subTest(kind=kind,mode=mode):
                    processed,held=self.server(self.archive() if mode=='conditional' else malformed,ranges=mode!='whole')
                    original,_=self.server(self.archive())
                    entry=pipeline.discover([{'filename':'decode.gtfs.zip','source':original,'country_code':'CA'}],{})[0]
                    entry['processed_url']=processed
                    cache=self.root/f'decode-{kind}-{mode}';cache.mkdir()
                    output=self.root/f'decode-out-{kind}-{mode}'
                    if mode=='conditional':
                        pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
                        old=(cache/'decode.zip').read_bytes()
                        held['data']=malformed;held['etag']='"two"'
                    result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
                    self.assertEqual(result['status'],'compiled')
                    self.assertEqual(result['source']['download_url_sha256'],pipeline.source_url_fingerprint(original))
                    self.assertEqual(result['source']['recovered_source_errors'][0]['code'],'invalid_feed_or_budget')
                    if mode=='conditional':self.assertEqual((cache/'decode.zip').read_bytes(),old)
                    direct=pipeline.discover([{'filename':'bad.gtfs.zip','source':processed,'country_code':'CA','delivery':'direct'}],{})[0]
                    with self.assertRaises(pipeline.SourceRetrievalError):
                        pipeline.fetch_alternative(direct,cache/'bad.zip',1_000_000)
                    self.assertFalse((cache/'bad.zip').exists())

    def test_inconsistent_range_zip_directories_fall_back_or_remain_retriable(self):
        for kind in ['excess-record-count','short-directory-header','truncated-record-fields']:
            with self.subTest(kind=kind):
                data=bytearray(self.archive());end=data.rfind(b'PK\x05\x06')
                if kind=='excess-record-count':
                    struct.pack_into('<HH',data,end+8,100,100)
                elif kind=='short-directory-header':
                    struct.pack_into('<I',data,end+12,1)
                else:
                    central=struct.unpack_from('<I',data,end+16)[0]
                    struct.pack_into('<H',data,central+28,65535)
                processed,held=self.server(bytes(data))
                original,_=self.server(self.archive())
                entry=pipeline.discover([{'filename':'directory.gtfs.zip','source':original,'country_code':'CA'}],{})[0]
                entry['processed_url']=processed
                cache=self.root/kind;cache.mkdir()
                result=pipeline.compile_entry(entry,cache,self.root/(kind+'-output'),'2026-10-05',None,1_000_000,pipeline.PROFILES)
                self.assertEqual(result['status'],'compiled')
                self.assertEqual(result['source']['download_url_sha256'],pipeline.source_url_fingerprint(original))
                self.assertEqual(result['source']['recovered_source_errors'][0]['code'],'invalid_feed_or_budget')
                direct=pipeline.discover([{'filename':'broken.gtfs.zip','source':processed,'country_code':'CA','delivery':'direct'}],{})[0]
                with self.assertRaises(pipeline.SourceRetrievalError) as error:
                    pipeline.fetch_alternative(direct,cache/'broken.zip',1_000_000)
                self.assertEqual(error.exception.attempts[0]['code'],'invalid_feed_or_budget')
                self.assertFalse((cache/'broken.zip').exists())
                self.assertTrue(all(held['requests']),'malformed ranged directory never triggers a full bad download')

    def test_bounded_zip_header_corruption_matrix_preserves_fallback_and_cache(self):
        for kind in ['truncated-file','central-signature','local-signature','local-name-overflow','bad-crc','unsupported-version']:
            data=bytearray(self.archive());end=data.rfind(b'PK\x05\x06')
            central=struct.unpack_from('<I',data,end+16)[0]
            with zipfile.ZipFile(io.BytesIO(data)) as archive:local=archive.getinfo('routes.txt').header_offset
            if kind=='truncated-file':data=data[:-1000]
            elif kind=='central-signature':data[central:central+4]=b'BAD!'
            elif kind=='local-signature':data[local:local+4]=b'BAD!'
            elif kind=='local-name-overflow':struct.pack_into('<H',data,local+26,65535)
            elif kind=='bad-crc':
                while True:
                    name_len=struct.unpack_from('<H',data,central+28)[0]
                    if data[central+46:central+46+name_len]==b'routes.txt':break
                    central=data.index(b'PK\x01\x02',central+46+name_len)
                crc=struct.unpack_from('<I',data,central+16)[0]
                struct.pack_into('<I',data,central+16,crc^0xffffffff)
            else:struct.pack_into('<H',data,central+6,99)
            malformed=bytes(data)
            for mode in ['whole','ranged','conditional']:
                with self.subTest(kind=kind,mode=mode):
                    processed,held=self.server(self.archive() if mode=='conditional' else malformed,ranges=mode!='whole')
                    original,_=self.server(self.archive())
                    entry=pipeline.discover([{'filename':'matrix.gtfs.zip','source':original,'country_code':'CA'}],{})[0]
                    entry['processed_url']=processed
                    cache=self.root/f'matrix-{kind}-{mode}';cache.mkdir()
                    output=self.root/f'matrix-out-{kind}-{mode}'
                    if mode=='conditional':
                        pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
                        old=(cache/'matrix.zip').read_bytes()
                        held['data']=malformed;held['etag']='"two"'
                    result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
                    self.assertEqual(result['status'],'compiled')
                    self.assertEqual(result['source']['download_url_sha256'],pipeline.source_url_fingerprint(original))
                    self.assertEqual(result['source']['recovered_source_errors'][0]['code'],'invalid_feed_or_budget')
                    if mode=='conditional':self.assertEqual((cache/'matrix.zip').read_bytes(),old)
                    direct=pipeline.discover([{'filename':'bad.gtfs.zip','source':processed,'country_code':'CA','delivery':'direct'}],{})[0]
                    with self.assertRaises(pipeline.SourceRetrievalError):
                        pipeline.fetch_alternative(direct,cache/'bad.zip',1_000_000)
                    self.assertFalse((cache/'bad.zip').exists())

    def test_zip_decoder_boundaries_preserve_programmer_and_control_flow_errors(self):
        from types import SimpleNamespace
        archive=SimpleNamespace(getinfo=lambda name:SimpleNamespace(file_size=10,flag_bits=0))
        errors=[zipfile.BadZipFile('bad'),EOFError('truncated'),struct.error('short'),
                NotImplementedError('unsupported codec'),pipeline.zlib.error('bad deflate')]
        if pipeline.lzma:errors.append(pipeline.lzma.LZMAError('bad lzma'))
        for error in errors:
            with self.subTest(error=type(error).__name__):
                with patch.object(pipeline.zipfile,'ZipFile',side_effect=error):
                    with self.assertRaises(ValueError):pipeline.source_archive(io.BytesIO())
                archive.read=lambda info,error=error:(_ for _ in ()).throw(error)
                with self.assertRaises(ValueError):pipeline.archive_metadata(archive,'routes.txt')
        for error in [TypeError('programmer'),AssertionError('invariant'),RuntimeError('programmer'),
                      MemoryError('budget'),KeyboardInterrupt(),SystemExit(1)]:
            with self.subTest(preserved=type(error).__name__):
                with patch.object(pipeline.zipfile,'ZipFile',side_effect=error):
                    with self.assertRaises(type(error)) as caught:pipeline.source_archive(io.BytesIO())
                    self.assertIs(caught.exception,error)
                archive.read=lambda info,error=error:(_ for _ in ()).throw(error)
                with self.assertRaises(type(error)) as caught:pipeline.archive_metadata(archive,'routes.txt')
                self.assertIs(caught.exception,error)
        for codec in ['zlib','bz2','lzma']:
            archive.read=lambda info:(_ for _ in ()).throw(RuntimeError(f'Compression requires the (missing) {codec} module'))
            with self.assertRaises(ValueError):pipeline.archive_metadata(archive,'routes.txt')
        for size in range(30):
            with self.assertRaises(ValueError):pipeline.unpack_zip_metadata('<4s5H3I2H',b'X'*size)
        for size in range(46):
            with self.assertRaises(ValueError):pipeline.unpack_zip_metadata('<4s6H3I5H2I',b'X'*size)

    def test_lineage_fallback_enforces_exact_source_review_before_fetch(self):
        from urllib.error import HTTPError
        allowed, held = self.server(self.archive())
        denied = 'https://reviewed.example/rail.zip'
        row = {'filename': 'jp_rail.gtfs.zip', 'source': 'https://operator.example/old.zip',
               'country_code': 'JP', 'lineage': [
                   {'source': 'https://publisher.ru/rail.zip'},
                   {'source': 'https://PUBLISHER.RU./rail.zip'},
                   {'source': denied}, {'source': denied + '#fragment'},
                   {'source': 'https://REVIEWED.example:443/rail.zip'},
                   {'source': allowed}]}
        # The reviewed original has changed in the primary row, but still appears
        # in lineage; its exact-source prohibition still applies to acquisition.
        rules = {'sources': {'jp_rail.gtfs.zip': {'expected_source': denied,
                  'prohibit_frequency_use': True, 'license_url': 'https://reviewed.example/terms'}}}
        entry = pipeline.discover([row], rules)[0]
        self.assertEqual(entry['status'], 'pending')
        eligible = [entry['processed_url'], row['source'], 'https://publisher.ru/rail.zip',
                    'https://PUBLISHER.RU./rail.zip', allowed]
        self.assertEqual(pipeline.source_candidates(entry), eligible)
        entry = json.loads(json.dumps(entry))  # The worker receives the same rules.
        seen = []
        real_get = pipeline.get
        def fetch(url, headers=None, **kwargs):
            seen.append(url)
            if url != allowed:
                raise HTTPError(url, 404, 'Missing fixture', {}, io.BytesIO())
            return real_get(url, headers, **kwargs)
        cache, output = self.root/'policy-cache', self.root/'policy-output'
        cache.mkdir()
        with patch.object(pipeline, 'get', side_effect=fetch):
            result = pipeline.compile_entry(entry, cache, output, '2026-10-05', None,
                                            1_000_000, pipeline.PROFILES)
        self.assertEqual(result['status'], 'compiled')
        self.assertEqual(result['source']['download_url'], allowed)
        self.assertEqual(set(seen), set(eligible))
        self.assertTrue(held['requests'])
        self.assertEqual(len(result['source']['recovered_source_errors']), 4)

    def test_source_rules_are_exact_and_unknown_rights_remain_eligible(self):
        rule = {'sources': {'other.gtfs.zip': {'expected_source': 'https://reviewed.example/rail.zip',
                'prohibit_frequency_use': True, 'terms_url': 'https://reviewed.example/terms'},
                'blocked.gtfs.zip': {'expected_source': 'https://publisher.ru/rail.zip',
                'prohibit_frequency_use': True, 'license_url': 'https://publisher.ru/terms'}}}
        row = {'filename': 'rail.gtfs.zip', 'source': 'https://unreviewed.example/rail.zip',
               'country_code': 'JP', 'lineage': [{'source': 'https://reviewed.example/rail.zip'},
                                               {'source': 'https://reviewed.example/different.zip'}]}
        entry = pipeline.discover([row], rule)[0]
        self.assertEqual(entry['terms']['state'], 'not_provided')
        self.assertEqual(entry['status'], 'pending')
        self.assertEqual(pipeline.source_candidates(entry), [entry['processed_url'], row['source'],
                                                             'https://reviewed.example/different.zip'])
        before = pipeline.source_candidates(entry)
        entry['catalogue']['country_code'] = 'RU'
        self.assertEqual(pipeline.source_candidates(entry), before)
        entry['catalogue']['lineage'].append({'source': 'https://PUBLISHER.RU./rail.zip'})
        self.assertEqual(pipeline.source_candidates(entry), before)

    def test_adelaide_credit_and_terms_are_scoped_to_the_reviewed_publisher(self):
        rules = json.loads((Path(__file__).parents[1] / 'styles/data-src/frequency-source-rules.json').read_text())
        row = {'filename': 'au-sa_Adelaide-Metro.gtfs.zip', 'country_code': 'AU',
               'source': 'https://gtfs.adelaidemetro.com.au/v1/static/latest/google_transit.zip'}
        entry = pipeline.discover([row], rules)[0]
        self.assertEqual(entry['status'], 'pending')
        self.assertIn('CC-BY-4.0', entry['terms']['spdx_identifiers'])
        self.assertIn('https://www.adelaidemetro.com.au/developer-info', entry['terms']['terms_urls'])
        self.assertIn('Adelaide Metro – Department for Infrastructure and Transport, South Australia',
                      entry['catalogue']['attribution_text'])
        for variant in [{**row, 'source': row['source'] + '.new'}, {**row, 'filename': 'other.gtfs.zip'}]:
            alternate = pipeline.discover([variant], rules)[0]
            self.assertNotIn('CC-BY-4.0', alternate['terms']['spdx_identifiers'])
            self.assertNotIn('attribution_text', alternate['catalogue'])

    def test_new_source_rule_prevents_conditional_or_offline_cache_reuse(self):
        from urllib.error import HTTPError
        url, held = self.server(self.archive())
        row = {'filename': 'rail.gtfs.zip', 'source': 'https://operator.example/rail.zip',
               'country_code': 'JP', 'lineage': [{'source': url}]}
        entry = pipeline.discover([row], {})[0]
        entry['processed_url'] = url
        cache, output = self.root/'rule-cache', self.root/'rule-output'
        cache.mkdir()
        pipeline.compile_entry(entry, cache, output, '2026-10-05', None, 1_000_000, pipeline.PROFILES)
        entry['denied_source_urls'] = [url]
        seen = []
        def unavailable(target, headers=None, **kwargs):
            seen.append(target)
            raise HTTPError(target, 404, 'Missing fixture', {}, io.BytesIO())
        with patch.object(pipeline, 'get', side_effect=unavailable), \
             self.assertRaises(pipeline.SourceRetrievalError):
            pipeline.compile_entry(entry, cache, output, '2026-10-05', None, 1_000_000, pipeline.PROFILES)
        self.assertEqual(seen, [row['source']])

    def test_unsafe_refresh_target_does_not_become_an_offline_cache_success(self):
        url, held = self.server(self.archive())
        entry = pipeline.discover([{'filename': 'rail.gtfs.zip', 'source': url, 'country_code': 'JP'}], {})[0]
        entry['processed_url'] = url
        cache, output = self.root/'target-cache', self.root/'target-output'
        cache.mkdir()
        pipeline.compile_entry(entry, cache, output, '2026-10-05', None, 1_000_000, pipeline.PROFILES)
        with patch.object(pipeline, 'get', side_effect=pipeline.UnsafeSourceURL('Non-public acquisition address')), \
             self.assertRaises(pipeline.SourceRetrievalError) as caught:
            pipeline.compile_entry(entry, cache, output, '2026-10-05', None, 1_000_000, pipeline.PROFILES)
        self.assertEqual(caught.exception.attempts[0]['code'], 'unsafe_source_url')
        self.assertEqual(pipeline.classify_failure(caught.exception), ('source_retrieval_error', 'retrieval'))

    def test_all_source_404s_are_recoverable_with_inspectable_attempts(self):
        from urllib.error import HTTPError
        row={'filename':'jp_rail.gtfs.zip','source':'https://operator.example/rail.zip','country_code':'JP'}
        entry=pipeline.discover([row],{})[0]
        cache,output=self.root/'missing-cache',self.root/'missing-output'
        cache.mkdir()
        def only_404(url, headers=None, **kwargs):
            raise HTTPError(url,404,'Not Found',{},io.BytesIO())
        with patch.object(pipeline,'get',side_effect=only_404):
            with self.assertRaises(pipeline.SourceRetrievalError) as context:
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(len(context.exception.attempts),2)
        self.assertEqual({x['code'] for x in context.exception.attempts},{'http_404'})
        self.assertEqual(pipeline.classify_failure(context.exception),('source_http_404','retrieval'))
        self.assertFalse((cache/'jp_rail.zip').exists())

    def test_bad_conditional_refresh_keeps_last_good_zip_until_alternative_succeeds(self):
        original, _ = self.server(self.archive())
        row={'filename':'de_rail.gtfs.zip','source':original,'country_code':'DE'}
        entry=pipeline.discover([row],{})[0]
        # First successful version fetched through the processed endpoint.
        entry['processed_url']=original
        cache,output=self.root/'bad-cache',self.root/'bad-output'
        cache.mkdir()
        pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        old=(cache/'de_rail.zip').read_bytes()
        # Conditional 200 responds with broken, non-ZIP bytes. Fall back
        # on the original URL rather than overwriting the good cached ZIP.
        entry['processed_url']='https://broken.example/process.zip'
        meta=json.loads((cache/'de_rail.meta.json').read_text())
        meta['download_url']=entry['processed_url']
        (cache/'de_rail.meta.json').write_text(json.dumps(meta))
        real_get=pipeline.get
        def broken(url, headers=None, **kwargs):
            if url==entry['processed_url']:
                from email.message import Message
                class Response(io.BytesIO):
                    status=200
                    headers={'Content-Length':'10','ETag':'"new"'}
                    def __enter__(self): return self
                    def __exit__(self,*_): self.close()
                return Response(b'not-a-zip')
            return real_get(url,headers, **kwargs)
        with patch.object(pipeline,'get',side_effect=broken):
            result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(result['status'],'compiled')
        self.assertEqual((cache/'de_rail.zip').read_bytes(),old)
        self.assertEqual(result['source']['download_url'],original)

    def test_recent_cached_rail_is_retained_during_outage_without_false_refresh(self):
        from urllib.error import HTTPError
        original,_=self.server(self.archive())
        entry=pipeline.discover([{'filename':'jp_cache.gtfs.zip','source':original,
                                  'country_code':'JP'}],{})[0]
        entry['processed_url']=original
        cache,output=self.root/'offline-cache',self.root/'offline-output'
        cache.mkdir()
        good=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(good['status'],'compiled')
        old_retrieved=good['source']['retrieved']
        old_checked=good['source']['checked']

        def offline(url,headers=None, **kwargs):
            raise HTTPError(url,503,'Service unavailable',{'Retry-After':'120'},io.BytesIO())
        with patch.object(pipeline,'get',side_effect=offline):
            stale=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(stale['status'],'compiled', 'local data may continue within prior validity')
        self.assertTrue(stale['source']['offline_cached'])
        self.assertEqual(stale['source']['retrieved'],old_retrieved)
        self.assertEqual(stale['source']['checked'],old_checked,
                         'an inaccessible publisher has not confirmed freshness')
        self.assertTrue(stale['source']['recovered_source_errors'])

        restored=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(restored['status'],'compiled')
        self.assertFalse(restored['source']['offline_cached'],
                         '304 confirms the cached revision is accessible again')
        self.assertEqual(restored['source']['recovered_source_errors'],[])

    def test_expired_or_mismatched_source_cache_does_not_mask_outage(self):
        from urllib.error import HTTPError
        original,_=self.server(self.archive())
        entry=pipeline.discover([{'filename':'jp_old.gtfs.zip','source':original,'country_code':'JP'}],{})[0]
        entry['processed_url']=original
        cache,output=self.root/'expired-cache',self.root/'expired-output'
        cache.mkdir()
        pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        meta_file=cache/'jp_old.meta.json'
        meta=json.loads(meta_file.read_text())
        def unavailable(url,headers=None, **kwargs):
            raise HTTPError(url,404,'Gone',{},io.BytesIO())
        meta['checked']='2020-01-01'
        meta_file.write_text(json.dumps(meta))
        with patch.object(pipeline,'get',side_effect=unavailable):
            with self.assertRaises(pipeline.SourceRetrievalError):
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        meta['checked']=old_date=__import__('datetime').date.today().isoformat()
        meta['download_url']='https://different.example/previous-source.zip'
        meta.pop('download_url_sha256',None)  # exercise legacy full-URL mismatch
        meta_file.write_text(json.dumps(meta))
        with patch.object(pipeline,'get',side_effect=unavailable):
            with self.assertRaises(pipeline.SourceRetrievalError):
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)

    def test_bounded_retries_respect_publisher_backoff_and_do_not_repeat_404(self):
        from urllib.error import HTTPError
        attempts=[]
        def transient(request, timeout=45, **kwargs):
            attempts.append(request.full_url)
            if len(attempts)<3:
                code=429 if len(attempts)==1 else 503
                raise HTTPError(request.full_url,code,'Temporary',{'Retry-After':'0'},io.BytesIO())
            return io.BytesIO(b'ok')
        with patch.object(pipeline,'urlopen',side_effect=transient), patch.object(pipeline.time,'sleep') as sleep:
            with pipeline.get('https://example.net/rail.zip') as response:
                self.assertEqual(response.read(),b'ok')
        self.assertEqual(len(attempts),3)
        self.assertEqual(sleep.call_count,2)

        def permanent(request, timeout=45, **kwargs):
            attempts.append(request.full_url)
            raise HTTPError(request.full_url,404,'Not Found',{},io.BytesIO())
        attempts.clear()
        with patch.object(pipeline,'urlopen',side_effect=permanent), patch.object(pipeline.time,'sleep') as sleep:
            with self.assertRaises(HTTPError):
                pipeline.get('https://example.net/missing.zip')
        self.assertEqual(len(attempts),1,'retry the alternate feed, not the dead 404 itself')
        sleep.assert_not_called()

        def delayed(request, timeout=45, **kwargs):
            raise HTTPError(request.full_url,429,'Rate Limited',{'Retry-After':'120'},io.BytesIO())
        with patch.object(pipeline,'urlopen',side_effect=delayed), patch.object(pipeline.time,'sleep') as sleep:
            with self.assertRaises(HTTPError):
                pipeline.get('https://example.net/rate-limited.zip')
        sleep.assert_not_called()

    def test_compile_failure_remains_retry_pending_in_durable_inventory(self):
        catalogue=self.root/'input.json';catalogue.write_text(json.dumps([
            {'filename':'jp_rail.gtfs.zip','country_code':'JP',
             'source':'https://operator.example/rail.zip'}]))
        cache,output=self.root/'main-cache',self.root/'main-out'
        errors=[{'url':'https://api.transitous.org/gtfs/jp_rail.gtfs.zip',
                 'code':'http_404','message':'Not found'},
                {'url':'https://operator.example/rail.zip','code':'http_404',
                 'message':'Not found'}]
        from unittest.mock import patch as mock_patch
        with mock_patch('sys.argv',['global-service-frequency.py','--catalogue',str(catalogue),
                                    '--cache',str(cache),'--output',str(output),'--date','2026-10-05']), \
             mock_patch.object(pipeline,'compile_entry_isolated',side_effect=pipeline.SourceRetrievalError(errors)):
            pipeline.main()
        inventory=json.loads((output/'inventory-0.json').read_text())
        self.assertEqual(inventory['counts'],{'retry_pending':1})
        record=inventory['entries'][0]
        self.assertTrue(record['retry_eligible'])
        self.assertEqual(record['reason_code'],'source_http_404')
        self.assertEqual(len(record['source_attempts']),2)
        self.assertEqual(record['next_action'],'repair_or_find_feed_url')

    def test_cache_policy_failures_keep_explicit_durable_retry_actions(self):
        from contextlib import redirect_stdout
        for error_type, expected_code in [(pipeline.CachePolicyBlocked, 'source_cache_policy_restriction'),
                                          (pipeline.CachePolicyUnresolved, 'unresolved_source_cache_policy')]:
            with self.subTest(code=expected_code):
                row = self.reference_lifecycle_entry('https://public.test/static')['catalogue']
                catalogue = self.root / (expected_code + '.json')
                catalogue.write_text(json.dumps([row]))
                output = self.root / (expected_code + '-out')
                attempts = [pipeline.source_attempt(row['source'], error_type())]
                with patch('sys.argv', ['global-service-frequency.py', '--catalogue', str(catalogue),
                           '--cache', str(self.root / 'policy-main-cache'), '--output', str(output), '--date', '2026-10-05']), \
                     patch.object(pipeline, 'compile_entry_isolated', side_effect=pipeline.SourceRetrievalError(attempts)), \
                     redirect_stdout(io.StringIO()):
                    pipeline.main()
                inventory = json.loads((output / 'inventory-0.json').read_text())
                self.assertEqual(inventory['counts'], {'retry_pending': 1})
                record = inventory['entries'][0]
                self.assertEqual(record['reason_code'], expected_code)
                self.assertEqual(record['failure_stage'], 'retrieval')
                self.assertTrue(record['retry_eligible'])
                self.assertEqual(record['next_action'], 'refresh_from_permitted_source_or_review_cache_policy')
                self.assertEqual(record['source_attempts'], attempts)

    def test_retry_after_parses_seconds_dates_past_and_invalid_values(self):
        from email.utils import formatdate
        now = 1791536400.0
        cases = [('0', 0), (' 8 ', 8), ('120', 120),
                 (formatdate(now + 5, usegmt=True), 5),
                 (formatdate(now + 3600, usegmt=True), 3600),
                 (formatdate(now - 10, usegmt=True), 0),
                 (None, None), ('', None), ('later', None), ('-1', None), ('1.5', None)]
        for value, expected in cases:
            with self.subTest(value=value):
                self.assertEqual(pipeline.retry_after_delay(value, now), expected)

    def test_retry_after_calendar_rejects_invalid_http_dates(self):
        now = pipeline.dt.datetime(2026, 11, 7, tzinfo=pipeline.dt.timezone.utc).timestamp()
        for value in ['Mon, 07 Nov 2026 00:10:00 GMT', 'Foo, 07 Nov 2026 00:10:00 GMT',
                      'Wed, 31 Feb 2027 00:10:00 GMT', 'Sat, 07 Nov 2026 24:00:00 GMT',
                      'Sat, 07 Nov 2026 00:10:00 +0000', 'Sat, 07 Nov 2026 00:10:00 UTC',
                      '07 Nov 2026 00:10:00 GMT', 'Sat, 7 Nov 2026 00:10:00 GMT']:
            with self.subTest(value=value):
                self.assertIsNone(pipeline.retry_after_delay(value, now))

    def test_retry_after_calendar_obsolete_forms_follow_utc_and_rolling_century(self):
        now = pipeline.dt.datetime(2090, 1, 1, 12, tzinfo=pipeline.dt.timezone.utc).timestamp()
        for value in ['Sun, 01 Jan 2090 12:08:00 GMT', 'Sunday, 01-Jan-90 12:08:00 GMT',
                      'Sun Jan  1 12:08:00 2090']:
            with self.subTest(value=value):
                self.assertEqual(pipeline.retry_after_delay(value, now), 480)
        # The 50-year boundary is an instant, not only a calendar year.
        now = pipeline.dt.datetime(2040, 1, 1, 12, tzinfo=pipeline.dt.timezone.utc).timestamp()
        self.assertEqual(pipeline.retry_after_delay('Sunday, 01-Jan-90 12:00:00 GMT', now),
                         pipeline.dt.datetime(2090, 1, 1, 12, tzinfo=pipeline.dt.timezone.utc).timestamp() - now)
        self.assertEqual(pipeline.retry_after_delay('Monday, 01-Jan-90 12:00:01 GMT', now), 0)
        self.assertIsNone(pipeline.retry_after_delay('Sunday, 01-Jan-90 12:00:01 GMT', now))

    def test_retry_after_calendar_invalid_weekday_cannot_create_a_persistent_pause(self):
        from urllib.error import HTTPError
        now = pipeline.dt.datetime(2026, 11, 7, tzinfo=pipeline.dt.timezone.utc).timestamp()
        url = 'https://operator.example/rail.zip'
        for number, header in enumerate(['Mon, 07 Nov 2026 00:10:00 GMT', 'Foo, 07 Nov 2026 00:10:00 GMT']):
            with self.subTest(header=header):
                state = pipeline.retry.RetryAfterCache(self.root / f'invalid-date-cache-{number}', clock=lambda: now)
                def unavailable(request, timeout=45, **kwargs):
                    raise HTTPError(request.full_url, 503, 'Unavailable', {'Retry-After':header}, io.BytesIO())
                with patch.object(pipeline, 'urlopen', side_effect=unavailable) as request, \
                     patch.object(pipeline.time, 'sleep') as sleep:
                    with self.assertRaises(HTTPError) as caught:
                        pipeline.get(url, retry_state=state)
                self.assertEqual(request.call_count, 3)
                self.assertEqual([call.args[0] for call in sleep.call_args_list], [1.0, 2.0])
                self.assertFalse(state.path(url).exists())
                self.assertFalse(hasattr(caught.exception, 'retry_after_not_before'))
                caught.exception.close()

    def test_retry_after_calendar_valid_obsolete_deadline_is_retained_without_another_request(self):
        from urllib.error import HTTPError
        now = pipeline.dt.datetime(2090, 1, 1, 12, tzinfo=pipeline.dt.timezone.utc).timestamp()
        url = 'https://operator.example/rail.zip'
        for number, header in enumerate(['Sun, 01 Jan 2090 12:08:00 GMT',
                                          'Sunday, 01-Jan-90 12:08:00 GMT', 'Sun Jan  1 12:08:00 2090']):
            with self.subTest(header=header):
                state = pipeline.retry.RetryAfterCache(self.root / f'valid-date-cache-{number}', clock=lambda: now)
                def unavailable(request, timeout=45, **kwargs):
                    raise HTTPError(request.full_url, 503, 'Unavailable', {'Retry-After':header}, io.BytesIO())
                with patch.object(pipeline, 'urlopen', side_effect=unavailable) as request, \
                     patch.object(pipeline.time, 'sleep') as sleep:
                    with self.assertRaises(HTTPError) as caught:
                        pipeline.get(url, retry_state=state)
                    self.assertEqual(request.call_count, 1)
                    sleep.assert_not_called()
                    self.assertEqual(state.read(url)['not_before'], now + 480)
                    self.assertEqual(caught.exception.retry_after_not_before, now + 480)
                    caught.exception.close()
                    with self.assertRaises(pipeline.retry.RetryAfterDeferred):
                        pipeline.get(url, retry_state=state)
                    self.assertEqual(request.call_count, 1, 'retained hint stops the next acquisition too')

    def test_short_retry_after_date_waits_until_the_publisher_deadline(self):
        from email.utils import formatdate
        from urllib.error import HTTPError
        clock=[1791536400.0]
        deadline=clock[0]+5
        requests=[]
        def upstream(request,timeout=45, **kwargs):
            requests.append(clock[0])
            if len(requests)==1:
                raise HTTPError(request.full_url,503,'Unavailable',
                                {'Retry-After':formatdate(deadline,usegmt=True)},io.BytesIO())
            return io.BytesIO(b'ok')
        def advance(delay):
            clock[0]+=delay
        with patch.object(pipeline,'urlopen',side_effect=upstream), \
             patch.object(pipeline.time,'time',side_effect=lambda:clock[0]), \
             patch.object(pipeline.time,'sleep',side_effect=advance) as sleep:
            with pipeline.get('https://operator.example/rail.zip') as response:
                self.assertEqual(response.read(),b'ok')
        self.assertEqual(requests,[deadline-5,deadline])
        sleep.assert_called_once_with(5.0)

    def test_retry_after_dates_bound_requests_and_preserve_retry_pending_inventory(self):
        from email.utils import formatdate
        from urllib.error import HTTPError
        now = 1791536400.0
        for header, sleeps, count in [
                ('120', [], 1), (formatdate(now + 3600, usegmt=True), [], 1),
                (formatdate(now + 5, usegmt=True), [5.0, 5.0], 3),
                (formatdate(now - 5, usegmt=True), [0.0, 0.0], 3),
                ('invalid', [1.0, 2.0], 3)]:
            with self.subTest(header=header):
                def unavailable(request, timeout=45, **kwargs):
                    raise HTTPError(request.full_url,503,'Unavailable',{'Retry-After':header},io.BytesIO())
                with patch.object(pipeline,'urlopen',side_effect=unavailable) as request, \
                     patch.object(pipeline.time,'time',return_value=now), \
                     patch.object(pipeline.time,'sleep') as sleep:
                    with self.assertRaises(HTTPError) as caught:
                        pipeline.get('https://operator.example/rail.zip')
                self.assertEqual(request.call_count,count)
                self.assertEqual([x.args[0] for x in sleep.call_args_list],sleeps)
                caught.exception.close()
        catalogue=self.root/'delayed-catalogue.json'
        catalogue.write_text(json.dumps([{'filename':'delayed.gtfs.zip','country_code':'CA',
                                         'delivery':'direct','source':'https://operator.example/rail.zip'}]))
        cache,output=self.root/'delay-cache',self.root/'delay-output'
        def deferred(entry,*args):
            try:
                pipeline.get(entry['processed_url'])
            except HTTPError as error:
                raise pipeline.SourceRetrievalError([pipeline.source_attempt(entry['processed_url'],error)])
        def long_delay(request,timeout=45, **kwargs):
            raise HTTPError(request.full_url,429,'Rate Limited',
                            {'Retry-After':formatdate(now+3600,usegmt=True)},io.BytesIO())
        with patch('sys.argv',['global-service-frequency.py','--catalogue',str(catalogue),
                              '--cache',str(cache),'--output',str(output),'--date','2026-10-05']), \
             patch.object(pipeline,'compile_entry_isolated',side_effect=deferred), \
             patch.object(pipeline,'urlopen',side_effect=long_delay) as request, \
             patch.object(pipeline.time,'time',return_value=now), \
             patch.object(pipeline.time,'sleep') as sleep:
            pipeline.main()
        record=json.loads((output/'inventory-0.json').read_text())['entries'][0]
        self.assertEqual(request.call_count,1)
        sleep.assert_not_called()
        self.assertEqual(record['status'],'retry_pending')
        self.assertTrue(record['retry_eligible'])
        self.assertEqual(record['source_attempts'][0]['code'],'http_429')

    def archive(self,rail=True):
        data=io.BytesIO()
        with zipfile.ZipFile(data,'w',compression=zipfile.ZIP_DEFLATED) as z:
            def write(name,value):
                info=zipfile.ZipInfo(name,(2026,1,1,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED
                z.writestr(info,value)
            write('routes.txt','route_id,route_type,agency_id,route_short_name\nr,2,a,R\n' if rail else 'route_id,route_type\nb,3\n')
            write('agency.txt','agency_id,agency_name,agency_timezone\na,National Rail,Etc/UTC\n')
            write('feed_info.txt','feed_start_date,feed_end_date\n20260101,20261231\n')
            write('stops.txt','stop_id,stop_name,stop_lat,stop_lon\nA,A,30,31\nB,B,30.01,31\n')
            write('trips.txt','trip_id,route_id,service_id\nt,r,w\n')
            write('stop_times.txt','trip_id,stop_sequence,stop_id,departure_time\nt,1,A,08:00:00\nt,2,B,08:10:00\n')
            write('calendar.txt','service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nw,1,1,1,1,1,1,1,20260101,20261231\n')
            write('unused-padding.bin',bytes(range(256))*2000)
        return data.getvalue()

    def test_fixture_archive_bytes_do_not_depend_on_wall_clock(self):
        with patch('zipfile.time.localtime',return_value=(2026,1,1,0,0,0,0,1,0)):
            first=self.archive()
        with patch('zipfile.time.localtime',return_value=(2026,10,9,11,0,2,4,282,0)):
            second=self.archive()
        self.assertEqual(first,second)
        with zipfile.ZipFile(io.BytesIO(first)) as archive:
            self.assertTrue(all(info.date_time==(2026,1,1,0,0,0) for info in archive.infolist()))

    def server(self,data,ranges=True,change=False,last_modified=False):
        held={'requests':[],'conditional_requests':[],'range_validators':[],'etag':None if last_modified else '"one"','last_modified':'Mon, 01 Jun 2026 00:00:00 GMT' if last_modified else None,'data':data}
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                data=held['data']
                range_value=self.headers.get('Range');held['requests'].append(range_value)
                validator=self.headers.get('If-Range');held['range_validators'].append(validator)
                held['conditional_requests'].append((self.headers.get('If-None-Match'),self.headers.get('If-Modified-Since')))
                if held.get('redirect_sequence'):
                    self.send_response(302);self.send_header('Location',held['redirect_sequence'].pop(0));self.end_headers();return
                if held.get('force_304'):
                    self.send_response(304);self.end_headers();return
                if held.get('redirect'):
                    self.send_response(302);self.send_header('Location',held['redirect']);self.end_headers();return
                if held.get('retry_after'):
                    self.send_response(503);self.send_header('Retry-After',held['retry_after']);self.end_headers();return
                if held['etag'] and self.headers.get('If-None-Match')==held['etag'] or held['last_modified'] and self.headers.get('If-Modified-Since')==held['last_modified']:
                    self.send_response(304);self.end_headers();return
                if change and len(held['requests'])>1:held['etag']='"two"'
                if ranges and range_value and (not validator or not validator.startswith('W/') and validator in [held['etag'],held['last_modified']]):
                    value=range_value.split('=')[1]
                    if value.startswith('-'):start,end=max(0,len(data)-int(value[1:])),len(data)-1
                    else:start,end=map(int,value.split('-'));end=min(end,len(data)-1)
                    body=data[start:end+1];self.send_response(206);self.send_header('Content-Range',f'bytes {start}-{end}/{len(data)}')
                else:body=data;self.send_response(200)
                self.send_header('Content-Length',str(len(body)))
                if held['etag']:self.send_header('ETag',held['etag'])
                if held['last_modified']:self.send_header('Last-Modified',held['last_modified'])
                self.end_headers();self.wfile.write(body)
            def log_message(self,*args):pass
        server=ThreadingHTTPServer(('127.0.0.1',0),Handler);thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        self.addCleanup(server.server_close);self.addCleanup(server.shutdown)
        self.fixture_ports.add(server.server_port)
        return 'http://127.0.0.1:'+str(server.server_port)+'/feed.zip',held

    def test_range_inspection_full_fallback_and_revision_changes(self):
        data=self.archive()
        url,held=self.server(data)
        remote=pipeline.RemoteZip(url,1_000_000)
        self.assertIn(b'National',remote.table('agency.txt'))
        self.assertTrue(all(held['requests']))
        self.assertEqual(remote.download(),data)
        url,_=self.server(data,ranges=False)
        self.assertIn(b'route_id',pipeline.RemoteZip(url,1_000_000).table('routes.txt'))
        with self.assertRaisesRegex(ValueError,'budget'):pipeline.RemoteZip(url,100)
        url,_=self.server(data,change=True)
        remote=pipeline.RemoteZip(url,1_000_000)
        with self.assertRaisesRegex(ValueError,'changed'):remote.table('routes.txt')

    def test_bus_filter_and_shapeless_frequency_data_are_real_pipeline_outputs(self):
        cache,output=self.root/'cache',self.root/'out';cache.mkdir()
        row={'filename':'eg_rail.gtfs.zip','source':'https://example.org/feed.zip','country_code':'EG','human_name':'National Rail','spdx_license_identifier':'CC-BY-4.0'}
        entry=pipeline.discover([row],{})[0]
        url,_=self.server(self.archive(rail=False));entry['processed_url']=url
        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(result['status'],'no_rail');self.assertFalse((cache/'eg_rail.zip').exists())
        url,_=self.server(self.archive());entry['processed_url']=url
        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(result['status'],'compiled');self.assertEqual(result['mapped_segments'],0);self.assertGreater(result['unmapped_segments'],0)
        import gzip
        with gzip.open(output/result['output'],'rt') as file:feed=json.load(file)
        self.assertEqual(feed['unmapped_segments'][0]['profiles']['am']['display_tph'],.5)
        self.assertIn('National Rail',feed['source']['attribution'])
        retrieved=feed['source']['retrieved']
        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(result['source']['retrieved'],retrieved)

    def test_weak_etags_use_date_ranges_or_a_bounded_whole_revision(self):
        data=self.archive()
        for date_validator in [False,True]:
            with self.subTest(date_validator=date_validator):
                url,held=self.server(data,last_modified=date_validator)
                held['etag']='W/"one"'
                remote=pipeline.RemoteZip(url,1_000_000)
                self.assertIn(b'National',remote.table('agency.txt'))
                self.assertEqual(remote.download(),data)
                self.assertEqual(remote.etag,'W/"one"')
                self.assertFalse(any(v and v.startswith('W/') for v in held['range_validators']))
                if date_validator:
                    self.assertIn(held['last_modified'],held['range_validators'])
                else:
                    self.assertEqual(held['requests'],['bytes=-65557',None])
        # The fallback retains the same byte budget as a range-capable feed.
        with self.assertRaisesRegex(ValueError,'budget'):
            pipeline.RemoteZip(url,100)

    def test_bus_only_fallback_invalidates_old_rail_cache_before_a_later_outage(self):
        from urllib.error import HTTPError
        processed,_=self.server(self.archive())
        original,_=self.server(self.archive(rail=False))
        entry=pipeline.discover([{'filename':'ca_changed.gtfs.zip','source':original,
                                 'country_code':'CA'}],{})[0]
        entry['processed_url']=processed
        cache,output=self.root/'changed-cache',self.root/'changed-output';cache.mkdir()
        first=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(first['status'],'compiled')
        archive=cache/'ca_changed.zip';old=archive.read_bytes()
        real_get=pipeline.get
        def missing_processed(url,headers=None,*,policy=None,retry_state=None):
            if url==processed:raise HTTPError(url,404,'Gone',{},io.BytesIO())
            return real_get(url,headers,policy=policy,retry_state=retry_state)
        with patch.object(pipeline,'get',side_effect=missing_processed):
            current=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(current['status'],'no_rail')
        self.assertFalse(archive.exists())
        self.assertFalse((output/'feeds/ca_changed.json.gz').exists())
        meta=json.loads((cache/'ca_changed.meta.json').read_text())
        self.assertTrue(meta['no_rail'])
        self.assertEqual(meta['download_url'],original)
        # Also cover an orphaned old ZIP: a persisted no-rail fact prevents
        # offline reuse even if the prior cache deletion was interrupted.
        archive.write_bytes(old)
        self.assertFalse(pipeline.valid_cached_archive(archive,meta,pipeline.source_candidates(entry)))
        def unavailable(url,headers=None,*,policy=None,retry_state=None):raise HTTPError(url,503,'Unavailable',{},io.BytesIO())
        with patch.object(pipeline,'get',side_effect=unavailable):
            with self.assertRaises(pipeline.SourceRetrievalError):
                pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertFalse((output/'feeds/ca_changed.json.gz').exists())

    def test_changed_cached_rail_archive_is_reclassified_when_bus_only(self):
        cache,output=self.root/'cache',self.root/'out';cache.mkdir()
        row={'filename':'eg_rail.gtfs.zip','source':'https://example.org/feed.zip','country_code':'EG','spdx_license_identifier':'CC-BY-4.0'}
        entry=pipeline.discover([row],{})[0]
        entry['processed_url'],held=self.server(self.archive())
        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(result['status'],'compiled')
        held['data']=self.archive(rail=False);held['etag']='"two"'
        for _ in range(2):
            result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
            self.assertEqual(result['status'],'no_rail')
            self.assertFalse((output/'feeds/eg_rail.json.gz').exists())
        self.assertEqual(json.loads((cache/'eg_rail.meta.json').read_text())['etag'],'"two"')

    def test_last_modified_revalidation_keeps_its_validator_type_across_304_and_200(self):
        cache,output=self.root/'cache',self.root/'out';cache.mkdir()
        row={'filename':'eg_rail.gtfs.zip','source':'https://example.org/feed.zip','country_code':'EG','spdx_license_identifier':'CC-BY-4.0'}
        entry=pipeline.discover([row],{})[0]
        entry['processed_url'],held=self.server(self.archive(),last_modified=True)
        first=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        metadata=json.loads((cache/'eg_rail.meta.json').read_text())
        self.assertIsNone(metadata['etag']);self.assertEqual(metadata['last_modified'],held['last_modified'])
        count=len(held['requests'])
        second=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(len(held['requests']),count+1)
        self.assertEqual(held['conditional_requests'][-1],(None,held['last_modified']))
        self.assertEqual(second['source']['retrieved'],first['source']['retrieved'])
        held['data']=self.archive(rail=False);held['last_modified']='Tue, 02 Jun 2026 00:00:00 GMT'
        for _ in range(2):
            result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
            self.assertEqual(result['status'],'no_rail')
        self.assertEqual(held['conditional_requests'][-1],(None,held['last_modified']))
        self.assertEqual(json.loads((cache/'eg_rail.meta.json').read_text())['last_modified'],held['last_modified'])

    def test_cached_304_response_is_closed_immediately(self):
        from urllib.error import HTTPError
        cache,output=self.root/'cache',self.root/'out';cache.mkdir()
        row={'filename':'eg_rail.gtfs.zip','source':'https://example.org/feed.zip','country_code':'EG','spdx_license_identifier':'CC-BY-4.0'}
        entry=pipeline.discover([row],{})[0]
        entry['processed_url'],_=self.server(self.archive())
        pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        stream=io.BytesIO()
        error=HTTPError(entry['processed_url'],304,'Not Modified',{},stream)
        self.addCleanup(stream.close)
        with patch.object(pipeline,'get',side_effect=error):
            result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(result['status'],'compiled')
        self.assertTrue(stream.closed)

    def test_bus_only_revision_removes_old_output_without_cache_metadata(self):
        cache,output=self.root/'cache',self.root/'out';cache.mkdir()
        row={'filename':'eg_rail.gtfs.zip','source':'https://example.org/feed.zip','country_code':'EG','spdx_license_identifier':'CC-BY-4.0'}
        entry=pipeline.discover([row],{})[0]
        entry['processed_url'],held=self.server(self.archive())
        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(result['status'],'compiled')
        (cache/'eg_rail.meta.json').unlink();held['data']=self.archive(rail=False)
        result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        self.assertEqual(result['status'],'no_rail')
        self.assertFalse((output/'feeds/eg_rail.json.gz').exists())

    def test_geometry_timeout_releases_working_set_before_stop_pair_retry(self):
        import gc
        import weakref

        class WorkingSet:
            pass

        cache, output = self.root / 'cache', self.root / 'out'
        cache.mkdir()
        row = {'filename': 'eg_rail.gtfs.zip', 'source': 'https://example.org/feed.zip',
               'country_code': 'EG', 'spdx_license_identifier': 'CC-BY-4.0'}
        entry = pipeline.discover([row], {})[0]
        entry['processed_url'], _ = self.server(self.archive())
        refs, calls = [], []
        original = pipeline.compiler.compile_feed

        def compile_once(path, config, date, geometry=False):
            calls.append(geometry)
            if geometry:
                straight = WorkingSet()
                cyclic = WorkingSet()
                cyclic.loop = cyclic
                refs.extend(map(weakref.ref, [straight, cyclic]))
                raise TimeoutError('geometry budget')
            self.assertIsNone(refs[0](), 'geometry frame still reachable via timeout traceback')
            self.assertIsNone(refs[1](), 'geometry cycle still resident at fallback entry')
            self.assertIsNone(config['rail_graph'])
            self.assertFalse(config['include_unmapped'])
            return original(path, config, date, geometry)

        if gc.isenabled():
            gc.disable()
            self.addCleanup(gc.enable)
        with patch.object(pipeline.compiler, 'compile_feed', new=compile_once):
            result = pipeline.compile_entry(entry, cache, output, '2026-10-05', None, 1_000_000, pipeline.PROFILES)
        self.assertEqual(calls, [True, False])
        self.assertEqual(result['status'], 'compiled')
        self.assertEqual(result['mapped_segments'], 0)
        self.assertGreater(result['unmapped_segments'], 0)

    def test_second_pass_failure_cannot_publish_or_start_a_third_attempt(self):
        cache, output = self.root / 'cache', self.root / 'out'
        cache.mkdir()
        row = {'filename': 'eg_rail.gtfs.zip', 'source': 'https://example.org/feed.zip',
               'country_code': 'EG', 'spdx_license_identifier': 'CC-BY-4.0'}
        entry = pipeline.discover([row], {})[0]
        entry['processed_url'], _ = self.server(self.archive())
        for error in (TimeoutError('fallback timeout'), MemoryError('fallback memory'), ValueError('invalid rows')):
            attempts = []
            def bounded(path, config, date, geometry=False):
                attempts.append(geometry)
                if geometry:
                    raise TimeoutError('geometry timeout')
                raise error
            with patch.object(pipeline.compiler, 'compile_feed', new=bounded):
                with self.assertRaises(type(error)):
                    pipeline.compile_entry(entry, cache, output, '2026-10-05', None, 1_000_000, pipeline.PROFILES)
            self.assertEqual(attempts, [True, False])
            self.assertFalse((output / 'feeds/eg_rail.json.gz').exists())

    def test_geometry_timeout_preserves_computed_national_frequencies(self):
        cache,output=self.root/'cache',self.root/'out';cache.mkdir()
        row={'filename':'eg_rail.gtfs.zip','source':'https://example.org/feed.zip','country_code':'EG','spdx_license_identifier':'CC-BY-4.0'}
        entry=pipeline.discover([row],{})[0]
        entry['processed_url'],_=self.server(self.archive())
        compile_feed=pipeline.compiler.compile_feed
        def bounded(path,config,date,geometry=False):
            if geometry:raise TimeoutError('geometry budget')
            return compile_feed(path,config,date,geometry)
        with patch.object(pipeline.compiler,'compile_feed',side_effect=bounded):
            result=pipeline.compile_entry(entry,cache,output,'2026-10-05',None,1_000_000,pipeline.PROFILES)
        import gzip
        with gzip.open(output/result['output'],'rt') as file:feed=json.load(file)
        self.assertEqual(result['status'],'compiled')
        self.assertEqual(feed['segments'],[])
        self.assertEqual(feed['unmapped_segments'][0]['profiles']['am']['display_tph'],.5)
        self.assertIn('time budget',feed['source']['geometry_audit']['reason'])
        self.assertEqual(len(feed['unmapped_stops']),2)

    def test_indexed_audit_counts_survive_timeout_and_compiled_cache_reuse(self):
        import gzip
        cache, output = self.root/'cache', self.root/'out'
        cache.mkdir()
        row = {'filename':'eg_rail.gtfs.zip', 'source':'https://example.org/feed.zip',
               'country_code':'EG', 'spdx_license_identifier':'CC-BY-4.0'}
        entry = pipeline.discover([row], {})[0]
        entry['processed_url'], _ = self.server(self.archive())
        args = (entry, cache, output, '2026-10-05', None, 1_000_000, pipeline.PROFILES)
        original = pipeline.compiler.compile_feed
        def bounded(path, config, date, geometry=False):
            if geometry:
                raise TimeoutError('geometry budget')
            return original(path, config, date, geometry)
        with patch.object(pipeline.compiler, 'PLAIN_AUDIT_ROWS', 0), patch.object(
                pipeline.compiler, 'compile_feed', side_effect=bounded):
            first = pipeline.compile_entry(*args)
        with patch.object(pipeline.compiler, 'compile_feed', side_effect=AssertionError('unexpected recompile')):
            second = pipeline.compile_entry(*args)
        self.assertEqual(first['unmapped_segments'], 1)
        self.assertEqual(second['unmapped_segments'], first['unmapped_segments'])
        self.assertEqual(second['acquisition_metrics']['compiled_cache_hits'], 1)
        with gzip.open(output/second['output'], 'rt') as file:
            feed = json.load(file)
        self.assertEqual(feed['segments'], [])
        self.assertEqual(feed['stops'], [])
        self.assertEqual(len(feed['unmapped_stops']), 2)
        self.assertNotIn('unmapped_segments', feed)
        pairs = list(pipeline.compiler.unmapped_rows(feed))
        self.assertEqual(pairs[0]['profiles']['am']['display_tph'], .5)
        self.assertNotIn('geometry', pairs[0])


class CompiledFeedReuse(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name)/'cached.json.gz'
        self.source = dict(id='jp_example', service_date='2026-12-28', sha256='a'*64,
                           input_signature='b'*64, checked='2026-12-27', retrieved='2026-12-22')
        self.meta = dict(checked='2026-12-28', download_url='https://example.org/feed',
                         download_url_sha256='c'*64, offline_cached=True)
        # Place the source last. Cache identity must be checked before replacement
        # even if reading all other records has already succeeded.
        self.data = dict(segments=[{'id':'one'}], agencies=[{'agency_id':'A'}],
                         routes=[{'route_id':'https://example.org/route?token=identity',
                                  'route_url':'https://example.org/display?token=private'}],
                         unmapped_groups=[['R','A','2027-01-01',[0,0]]],
                         unmapped_pairs=[['A','B',[0,1],0]], unmapped_profiles=[{'am':{'display_tph':2}}],
                         unmapped_format='stop-pairs-v1', source=self.source)

    def reuse(self):
        return pipeline.reuse_feed(self.path, 'jp_example', 'a'*64, '2026-12-28', 'b'*64, self.meta)

    def test_stream_records_across_chunk_boundaries_keep_identity_and_refresh_only_metadata(self):
        self.data['segments'] = [{'name':'鉄道', 'sequence':i} for i in range(4000)]
        initial = json.dumps(self.data, ensure_ascii=False).encode()
        self.assertGreater(len(initial), 131072)
        self.path.write_bytes(gzip.compress(initial))
        original = gzip.open
        def bounded(*args, **kwargs):
            source = original(*args, **kwargs)
            read = source.read
            def chunk(size=-1):
                self.assertTrue(0 < size <= 64*1024)
                return read(size)
            source.read = chunk
            return source
        with patch.object(pipeline.gzip, 'open', side_effect=bounded):
            summary = self.reuse()
        self.assertEqual(summary['mapped_segments'], 4000)
        self.assertEqual(summary['rail_routes'], 1)
        self.assertEqual(summary['unmapped_segments'], 2)
        output = json.loads(gzip.decompress(self.path.read_bytes()))
        self.assertEqual(output['segments'], self.data['segments'])
        self.assertEqual(output['source'], summary['source'])
        self.assertEqual(output['source']['checked'], self.meta['checked'])
        self.assertEqual(output['source']['retrieved'], self.source['retrieved'])
        self.assertTrue(output['source']['offline_cached'])
        self.assertEqual(output['routes'][0]['route_id'], self.data['routes'][0]['route_id'])
        self.assertNotIn('private', output['routes'][0]['route_url'])
        self.assertEqual(list(pipeline.compiler.unmapped_rows(output)), list(pipeline.compiler.unmapped_rows(self.data)))
        previous = self.path.read_bytes()
        self.assertEqual(self.reuse(), summary)
        self.assertEqual(self.path.read_bytes(), previous)

    def test_identity_misses_leave_stale_file_unchanged(self):
        for field in ('id','sha256','service_date','input_signature'):
            with self.subTest(field=field):
                data = {**self.data, 'source': {**self.source, field:'another'}}
                before = gzip.compress(json.dumps(data).encode())
                self.path.write_bytes(before)
                self.assertIsNone(self.reuse())
                self.assertEqual(self.path.read_bytes(), before)
                self.assertFalse(self.path.with_suffix('.tmp').exists())

    def test_bad_trailer_json_or_indexes_never_commit_partial_rewrites(self):
        encode = lambda data: gzip.compress(json.dumps(data).encode())
        cases = [
            encode(self.data)[:-4],
            gzip.compress((json.dumps(self.data)[:-1]+',"segments":[]}').encode()),
            encode({**self.data, 'segments':[float('nan')]}),
            encode({**self.data, 'agencies':[None]}),
            encode({**self.data, 'unmapped_pairs':[['A','B',[0],1]]}),
            encode({**self.data, 'unmapped_groups':[['R','A','2027-01-01',[True]]]}),
            encode({**self.data, 'unmapped_groups':[['R','A','2027-01-01',[-1]]]}),
            encode({**self.data, 'unmapped_groups':[['R','A','2027-01-01',[1]]]}),
            encode({**self.data, 'unmapped_format':'stop-pairs-v2'}),
            encode({**self.data, 'unmapped_segments':[]}),
            encode({k:v for k,v in self.data.items() if k != 'unmapped_profiles'}),
        ]
        for i, before in enumerate(cases):
            with self.subTest(i=i):
                self.path.write_bytes(before)
                with self.assertRaises((EOFError, ValueError)):
                    self.reuse()
                self.assertEqual(self.path.read_bytes(), before)
                self.assertFalse(self.path.with_suffix('.tmp').exists())


class PublicAcquisition(unittest.TestCase):
    """Run the real HTTP client against fake sockets; there is no real egress."""
    def setUp(self):
        self.responses = []
        self.sockets = []
        self.dns_calls = []
        owner = self
        class FakeSocket:
            def __init__(self, *args):
                self.sent = b''
                self.closed = False
                owner.sockets.append(self)
            def settimeout(self, value): self.timeout = value
            def setsockopt(self, *args): pass
            def connect(self, address): self.address = address
            def getpeername(self): return self.address
            def sendall(self, value): self.sent += value
            def makefile(self, *args):
                if not owner.responses:
                    raise AssertionError('Unexpected HTTP request')
                return io.BytesIO(owner.responses.pop(0))
            def close(self): self.closed = True
        self.socket_type = FakeSocket
        self.socket_factory = self.enterContext(patch.object(pipeline.socket, 'socket', side_effect=FakeSocket))
        self.resolver = self.enterContext(patch.object(pipeline.socket, 'getaddrinfo', side_effect=self.public_dns))
        self.sleep = self.enterContext(patch.object(pipeline.time, 'sleep'))

    def public_dns(self, host, port, **kwargs):
        self.dns_calls.append((host, port))
        return [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, '', ('93.184.216.34', port))]

    def response(self, code=200, headers=None, data=b'feed'):
        fields = {'Content-Length': str(len(data)), **(headers or {})}
        self.responses.append((f'HTTP/1.1 {code} Fixture\r\n' +
                               ''.join(f'{key}: {value}\r\n' for key, value in fields.items()) +
                               '\r\n').encode() + data)

    def test_literal_special_use_targets_are_blocked_before_dns_or_connect(self):
        addresses = ['0.0.0.0', '10.0.0.1', '100.64.0.1', '127.0.0.1',
                     '169.254.169.254', '172.16.0.1', '192.168.1.1', '192.0.0.8',
                     '192.0.2.1', '192.88.99.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
                     '[::]', '[::1]', '[fc00::1]', '[fe80::1]', '[fec0::1]', '[ff02::1]',
                     '[::ffff:127.0.0.1]', '[::ffff:8.8.8.8]', '[64:ff9b::a00:1]',
                     '[2002:7f00:1::]', '[2001::1]', '[2001:20::1]', '[2001:db8::1]', '[3fff::1]']
        for address in addresses:
            with self.subTest(address=address), self.assertRaises(pipeline.UnsafeSourceURL):
                pipeline.get('http://' + address + '/feed.zip')
        self.resolver.assert_not_called()
        self.socket_factory.assert_not_called()
        self.sleep.assert_not_called()

    def test_non_http_credentials_and_malformed_urls_never_resolve(self):
        urls = ['file:///tmp/feed.zip', 'ftp://operator.example/feed.zip', 'http:///feed.zip',
                'http://name:password@operator.example/feed.zip', 'http://operator.example:0/x',
                'http://operator.example:65536/x', 'http://operator.example:/x',
                'http://[fe80::1%25eth0]/x', 'http://operator.example\\@127.0.0.1/x',
                'http://operator.example/\nfeed.zip', ' http://operator.example/feed.zip',
                'http://operator.example/ feed.zip']
        for url in urls:
            with self.subTest(url=url), self.assertRaises(ValueError):
                pipeline.get(url)
        self.resolver.assert_not_called()
        self.socket_factory.assert_not_called()

    def test_dns_private_mixed_empty_and_legacy_numeric_targets_are_blocked(self):
        for host, addresses in [('private.example', ['10.1.2.3']),
                                ('mixed.example', ['93.184.216.34', '127.0.0.1']),
                                ('ipv6.example', ['fe80::1']), ('empty.example', []),
                                ('2130706433', ['127.0.0.1']), ('127.1', ['127.0.0.1']),
                                ('0x7f000001', ['127.0.0.1'])]:
            answers = [(socket.AF_INET6 if ':' in value else socket.AF_INET,
                        socket.SOCK_STREAM, socket.IPPROTO_TCP, '', (value, 80)) for value in addresses]
            with self.subTest(host=host), patch.object(pipeline.socket, 'getaddrinfo', return_value=answers), \
                 self.assertRaises(pipeline.UnsafeSourceURL):
                pipeline.get('http://' + host + '/feed.zip')
        self.socket_factory.assert_not_called()
        self.sleep.assert_not_called()

    def test_http_dns_is_pinned_and_original_host_range_and_conditions_survive(self):
        self.response(206, {'Content-Range': 'bytes 0-3/4', 'ETag': '"one"'})
        answers = self.public_dns('operator.example', 80)
        # A second resolution would rebind to loopback. The transport must not do it.
        self.resolver.side_effect = [answers, [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP,
                                               '', ('127.0.0.1', 80))]]
        with patch.dict('os.environ', {'http_proxy': 'http://127.0.0.1:1', 'HTTP_PROXY': 'http://127.0.0.1:1'}):
            with pipeline.get('http://operator.example/feed.zip?version=1',
                              {'Range': 'bytes=0-3', 'If-Range': '"one"', 'If-None-Match': '"old"'}) as response:
                self.assertEqual(response.status, 206)
                self.assertEqual(response.read(), b'feed')
        self.assertEqual(self.resolver.call_count, 1)
        self.assertEqual(self.sockets[0].address, ('93.184.216.34', 80))
        sent = self.sockets[0].sent.lower()
        for field in [b'get /feed.zip?version=1 http/1.1', b'host: operator.example',
                      b'range: bytes=0-3', b'if-range: "one"', b'if-none-match: "old"']:
            self.assertIn(field, sent)
        self.assertTrue(self.sockets[0].closed)

    def test_https_keeps_certificate_verification_and_original_sni_on_pinned_socket(self):
        import ssl
        self.response()
        context = ssl.create_default_context()
        seen = []
        def wrap(sock, server_hostname):
            self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)
            self.assertTrue(context.check_hostname)
            seen.append((sock.address, server_hostname))
            return sock
        with patch.object(context, 'wrap_socket', side_effect=wrap), \
             patch.object(pipeline.http.client.ssl, '_create_default_https_context', return_value=context):
            with pipeline.get('https://operator.example/feed.zip') as response:
                self.assertEqual(response.read(), b'feed')
        self.assertEqual(seen, [(('93.184.216.34', 443), 'operator.example')])
        self.assertEqual(self.resolver.call_count, 1)

    def test_peer_mismatch_is_rejected_before_request_bytes(self):
        with patch.object(self.socket_type, 'getpeername', return_value=('127.0.0.1', 80)), \
             self.assertRaises(pipeline.UnsafeSourceURL):
            pipeline.get('http://operator.example/feed.zip')
        self.assertEqual(len(self.sockets), 1)
        self.assertEqual(self.sockets[0].sent, b'')
        self.assertTrue(self.sockets[0].closed)
        self.sleep.assert_not_called()

    def test_checked_redirect_and_source_terms_are_independent_of_geography(self):
        for suffix in ['cn', 'RU.', 'ＲＵ', 'ir', 'kp', 'jp']:
            destination = f'http://publisher.{suffix}/feed.zip'
            _, host, _ = pipeline.parse_acquisition_url(destination)
            self.assertEqual(host, 'publisher.'+('ru' if suffix in ['RU.', 'ＲＵ'] else suffix))
            # HTTP Location values are ASCII. Use the normalized name on the wire.
            url = f'http://{host}/feed.zip'
            self.response(302, {'Location': url})
            self.response()
            with pipeline.get('http://operator.example/feed.zip',
                              policy=lambda value: pipeline.source_policy({}, value)) as response:
                self.assertEqual(response.read(), b'feed')
                self.assertEqual(response.url, url)
            self.assertEqual(self.dns_calls[-1], (host, 80))
            entry = {'denied_source_urls': [url]}
            with self.assertRaises(pipeline.SourcePolicyError):
                pipeline.source_policy(entry, destination)

    def test_every_redirect_hop_is_validated_before_destination_connect(self):
        for destination in ['http://127.0.0.1/feed.zip', 'http://169.254.169.254/feed.zip',
                            'http://[::1]/feed.zip', 'file:///tmp/feed.zip',
                            'http://user:password@operator.example/feed.zip',
                            'http://publisher.ru/feed.zip', 'http://denied.example/feed.zip']:
            self.sockets.clear()
            self.response(302, {'Location': destination})
            def policy(url):
                pipeline.source_policy({'denied_source_urls': ['http://denied.example/feed.zip',
                                                              'http://publisher.ru/feed.zip']}, url)
            with self.subTest(destination=destination), self.assertRaises(ValueError):
                pipeline.get('http://operator.example/feed.zip', policy=policy)
            self.assertEqual(len(self.sockets), 1)
            self.assertTrue(self.sockets[0].closed)
        self.sleep.assert_not_called()

    def test_redirect_dns_rebinding_and_mixed_answers_never_create_second_socket(self):
        self.response(302, {'Location': '/new.zip'})
        self.resolver.side_effect = [self.public_dns('operator.example', 80),
                                    [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP,
                                      '', ('10.0.0.1', 80))]]
        with self.assertRaises(pipeline.UnsafeSourceURL):
            pipeline.get('http://operator.example/feed.zip')
        self.assertEqual(self.resolver.call_count, 2)
        self.assertEqual(len(self.sockets), 1)
        self.assertTrue(self.sockets[0].closed)

    def test_public_redirect_chain_preserves_range_conditions_but_not_cross_host_auth(self):
        self.response(302, {'Location': '/next.zip'})
        self.response(307, {'Location': 'http://cdn.example/feed.zip'})
        self.response(206, {'Content-Range': 'bytes 0-3/4'})
        visited = []
        with pipeline.get('http://operator.example/feed.zip',
                          {'Range': 'bytes=0-3', 'If-Range': '"one"', 'Authorization': 'fixture',
                           'Cookie': 'fixture', 'Host': 'override.example'}, policy=visited.append) as response:
            self.assertEqual(response.read(), b'feed')
            self.assertEqual(response.url, 'http://cdn.example/feed.zip')
        self.assertEqual(visited, ['http://operator.example/feed.zip', 'http://operator.example/next.zip',
                                   'http://cdn.example/feed.zip'])
        self.assertEqual([host for host, _ in self.dns_calls], ['operator.example', 'operator.example', 'cdn.example'])
        for sock in self.sockets:
            self.assertIn(b'Range: bytes=0-3'.lower(), sock.sent.lower())
            self.assertIn(b'If-range: "one"'.lower(), sock.sent.lower())
            self.assertTrue(sock.closed)
        self.assertIn(b'Host: cdn.example', self.sockets[-1].sent)
        self.assertNotIn(b'override.example', self.sockets[-1].sent)
        self.assertNotIn(b'authorization:', self.sockets[-1].sent.lower())
        self.assertNotIn(b'cookie:', self.sockets[-1].sent.lower())

    def test_redirect_loop_limit_and_https_downgrade_are_bounded(self):
        for _ in range(6):
            self.response(302, {'Location': '/feed.zip'})
        with self.assertRaisesRegex(pipeline.UnsafeSourceURL, 'redirects'):
            pipeline.get('http://operator.example/feed.zip')
        self.assertEqual(len(self.sockets), 6)
        self.assertTrue(all(sock.closed for sock in self.sockets))
        self.sleep.assert_not_called()
        self.response(302, {'Location': 'http://cdn.example/feed.zip'})
        # HTTPS factory is substituted only for this no-network redirect test.
        with patch.object(pipeline.http.client, 'HTTPSConnection', pipeline.http.client.HTTPConnection), \
             self.assertRaisesRegex(pipeline.UnsafeSourceURL, 'downgrades'):
            pipeline.get('https://operator.example/feed.zip')
        self.assertEqual(len(self.sockets), 7)

    def test_304_errors_close_connections_and_non_public_attempts_are_structured(self):
        from urllib.error import HTTPError
        self.response(304, {'ETag': '"one"'}, b'')
        with self.assertRaises(HTTPError) as caught:
            pipeline.get('http://operator.example/feed.zip', {'If-None-Match': '"one"'})
        self.assertEqual(caught.exception.code, 304)
        caught.exception.close()
        self.assertTrue(self.sockets[0].closed)
        error = pipeline.UnsafeSourceURL('Non-public acquisition address')
        attempt = pipeline.source_attempt('http://127.0.0.1/feed.zip', error)
        self.assertEqual(attempt['code'], 'unsafe_source_url')
        self.assertEqual(pipeline.classify_failure(pipeline.SourceRetrievalError([attempt])),
                         ('source_retrieval_error', 'retrieval'))

    def test_eligible_literals_and_ipv6_dns_answers_do_not_require_second_resolution(self):
        for host, expected in [('93.184.216.34', ('93.184.216.34', 80)),
                               ('[2606:4700:4700::1111]', ('2606:4700:4700::1111', 80, 0, 0))]:
            self.response()
            with pipeline.get('http://' + host + '/feed.zip') as response:
                self.assertEqual(response.read(), b'feed')
            self.assertEqual(self.sockets[-1].address, expected)
        self.resolver.assert_not_called()
        answer = [(socket.AF_INET6, socket.SOCK_STREAM, socket.IPPROTO_TCP, '',
                   ('2606:4700:4700::1111', 80, 0, 0))]
        self.response()
        with patch.object(pipeline.socket, 'getaddrinfo', return_value=answer) as dns:
            with pipeline.get('http://ipv6.example/feed.zip') as response:
                self.assertEqual(response.read(), b'feed')
            dns.assert_called_once()
        self.assertEqual(self.sockets[-1].address, answer[0][-1])


if __name__=='__main__':unittest.main()
