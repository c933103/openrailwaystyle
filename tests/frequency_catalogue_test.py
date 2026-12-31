"""Source catalogue tests: no public feed download or API credentials needed."""
import csv
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest


spec=importlib.util.spec_from_file_location('frequency_catalogue',
    Path(__file__).parent.parent/'scripts/frequency_catalogue.py')
catalogue=importlib.util.module_from_spec(spec)
spec.loader.exec_module(catalogue)


class FrequencyCatalogue(unittest.TestCase):
    @staticmethod
    def insertion(added=b'{"name":"new"}, {"name":"next"}.\n'):
        prefix, suffix = b'{"sources":[{"name":"before"},\n', b'{"name":"after"}]}'
        parsed = [dict(name=name) for name in ('before', 'new', 'next', 'after')]
        sha = lambda data: hashlib.sha256(data).hexdigest()
        data = prefix + added + suffix
        proof = catalogue.ReviewedInsert('aa.json', sha(data), sha(prefix + suffix),
            len(prefix), len(added), 1, sha(json.dumps(parsed, sort_keys=True, separators=(',', ':')).encode()))
        return data, proof, parsed

    def test_reviewed_insert_preserves_order_and_binds_untouched_bytes(self):
        from unittest.mock import patch
        data, proof, parsed = self.insertion()
        with tempfile.TemporaryDirectory() as directory, patch.object(catalogue, 'REVIEWED_INSERT', proof):
            path = Path(directory) / proof.filename
            path.write_bytes(data)
            hashes, metadata = {}, {}
            for ref in ('a'*40, 'b'*40):
                rows = list(catalogue.read_transitous(directory, ref, hashes, metadata))
                url = 'https://github.com/public-transport/transitous/blob/' + ref + '/feeds/aa.json'
                self.assertEqual(rows, [('aa', source, url) for source in parsed])
                self.assertEqual(hashes, {proof.filename: proof.file_sha256})
                self.assertEqual(metadata[url], {'file_sha256':proof.file_sha256,
                    'blob_sha':hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()})
                self.assertEqual(path.read_bytes(), data)
            fixed = data.replace(b'.\n', b',\n').replace(b'next', b'updated')
            path.write_bytes(fixed)
            self.assertEqual([row for _,row,_ in catalogue.read_transitous(directory, ref)],
                             json.loads(fixed)['sources'])

    def test_unreviewed_input_or_inconsistent_proof_rejects_whole_file(self):
        from unittest.mock import patch
        data, proof, _ = self.insertion()
        def rejected(content, receipt, filename='aa.json', digest=None):
            with patch.object(catalogue, 'REVIEWED_INSERT', receipt):
                with self.assertRaisesRegex(ValueError, 'invalid JSON') as caught:
                    catalogue.read_source_list(content, 'a'*40, filename, digest or hashlib.sha256(content).hexdigest())
                self.assertNotIn('private', str(caught.exception))
        rejected(data, proof, 'bb.json')
        rejected(data, proof, digest='0'*64)
        for changed in (data + b' ', data.replace(b'new', b'private'), data.replace(b'after', b'other')):
            rejected(changed, proof)
            rejected(changed, proof, digest=proof.file_sha256)
        for overrides in [dict(offset=0), dict(size=proof.size-1), dict(position=0),
                          dict(parent_sha256='0'*64), dict(sources_sha256='0'*64)]:
            rejected(data, proof._replace(**overrides))
        for invalid in [b'{}.\n', b'{},"private".\n', b'{bad},{}.\n', b'{},{}!\n', b'{},{},{}.\n']:
            raw, receipt, _ = self.insertion(invalid)
            rejected(raw, receipt)

    def test_catalogue_records_the_reviewed_input_only_while_used(self):
        import sys
        from unittest.mock import patch
        data, proof, _ = self.insertion()
        with tempfile.TemporaryDirectory() as directory, patch.object(catalogue, 'REVIEWED_INSERT', proof):
            root = Path(directory)
            (root/'feeds').mkdir()
            (root/'license.json').write_text('[]')
            (root/'mobility.csv').write_text('id,data_type\n')
            for content, reviewed in [(data, True), (data.replace(b'.\n', b',\n'), False)]:
                (root/'feeds'/proof.filename).write_bytes(content)
                with patch.object(sys,'argv',['frequency_catalogue.py',
                        '--licences',str(root/'license.json'),'--feeds-directory',str(root/'feeds'),
                        '--mobility-csv',str(root/'mobility.csv'),'--transitous-ref','d'*40,
                        '--output',str(root/'combined.json'),'--report',str(root/'report.json')]):
                    catalogue.main()
                report = json.loads((root/'report.json').read_bytes())
                for field in (proof.filename, proof.file_sha256, proof.parent_sha256, proof.sources_sha256):
                    self.assertEqual(field in report['note'], reviewed)
                self.assertEqual(report['input_sha256']['transitous_feeds'], hashlib.sha256(
                    json.dumps({proof.filename:hashlib.sha256(content).hexdigest()},
                               separators=(',', ':')).encode()).hexdigest())

    def test_registry_errors_identify_the_pinned_input_without_dumping_content(self):
        ref = 'a' * 40
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'gb-sct.json'
            for data, reason in [
                    (b'{"sources": [\n{"name":"private"}.\n{}]}', 'line 2 column 19'),
                    (b'{"sources": ["private"]}\xff', 'byte offset 24'),
                    (b'{"sources": "private"}', 'expected an array of sources'),
                    (b'["private"]', 'expected an array of sources')]:
                with self.subTest(reason=reason):
                    path.write_bytes(data)
                    with self.assertRaises(ValueError) as caught:
                        list(catalogue.read_transitous(directory, ref))
                    failure = str(caught.exception)
                    self.assertIn(ref + '/feeds/gb-sct.json', failure)
                    self.assertIn(hashlib.sha256(data).hexdigest(), failure)
                    self.assertIn(reason, failure)
                    self.assertNotIn('private', failure)
                    self.assertNotIn(directory, failure)
            path.rename(Path(directory) / 'x\n::warning::private.json')
            with self.assertRaises(ValueError) as caught:
                list(catalogue.read_transitous(directory, ref))
            self.assertNotIn('private', str(caught.exception))
            self.assertNotIn('\n', str(caught.exception))

    def test_registry_decoder_limits_never_surface_raw_messages(self):
        from unittest.mock import patch
        data = b'{"sources":[]}'
        for error in (ValueError, RecursionError):
            with patch.object(catalogue.json, 'loads', side_effect=error('private')):
                with self.assertRaisesRegex(ValueError, 'JSON decoder limit') as caught:
                    catalogue.read_source_list(data, 'a'*40, 'be.json', hashlib.sha256(data).hexdigest())
                self.assertNotIn('private', str(caught.exception))

    def test_failed_region_stops_catalogue_publication_and_a_new_pin_recovers(self):
        import sys
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            feeds = root / 'feeds'
            feeds.mkdir()
            (root/'license.json').write_text('[]')
            (root/'mobility.csv').write_text('id,data_type\n')
            valid = b'{"sources":[{"name":"line","type":"http","url":"https://example.test/feed.zip"}]}'
            (feeds/'aa.json').write_bytes(valid)
            (feeds/'zz.json').write_bytes(b'{"sources":[{}.{ }]}')
            def build(ref):
                with patch.object(sys,'argv',['frequency_catalogue.py',
                        '--licences',str(root/'license.json'),'--feeds-directory',str(feeds),
                        '--mobility-csv',str(root/'mobility.csv'),'--transitous-ref',ref,
                        '--output',str(root/'combined.json'),'--report',str(root/'report.json')]):
                    catalogue.main()
            with self.assertRaisesRegex(ValueError, 'zz.json'):
                build('b'*40)
            for name in ('combined.json','report.json','publication-index.json'):
                self.assertFalse((root/name).exists())
            (feeds/'zz.json').write_bytes(valid.replace(b'line',b'rail').replace(b'feed.zip',b'other.zip'))
            build('c'*40)
            self.assertEqual(len(json.loads((root/'combined.json').read_bytes())), 2)
            self.assertEqual(json.loads((root/'report.json').read_bytes())['transitous_ref'], 'c'*40)

    def test_staging_pauses_signed_schedule_sources_but_retains_ordinary_queries(self):
        signed='https://fixture.blob.core.windows.net/feed.zip?sv=fixture-version&se=fixture-expiry&sp=rl&sr=c&sig=fixture-signature'
        ordinary='https://operator.test/feed.zip?token=public-selector&rid=ordinary-feed'
        ancillary='https://api.511.org/transit/datafeeds?api_key=fixture-issued-key&operator_id=fixture-operator'
        inputs=[{'filename':'signed.gtfs.zip','source':signed,'country_code':'NZ'},
                {'filename':'ordinary.gtfs.zip','source':ordinary,'country_code':'US','rt':[{'source':ancillary}]}]
        rows,counts=catalogue.build_catalogue(inputs,[],[])
        by_name={row['filename']:row for row in rows}
        self.assertEqual(counts['merged_entries'],2)
        self.assertEqual(counts['pending_access_review'],1)
        self.assertEqual(by_name['ordinary.gtfs.zip']['source'],ordinary)
        self.assertNotIn('access_review',by_name['ordinary.gtfs.zip'],'ancillary access metadata does not disable unrelated timetable acquisition')
        evidence=json.dumps(rows)
        for value in ['fixture-signature','fixture-issued-key','fixture-expiry','fixture-version','fixture-operator']:
            self.assertNotIn(value,evidence)
        signed_row=by_name['signed.gtfs.zip']
        self.assertEqual(signed_row['access_review'][0]['reason'],'signed_storage_access')
        self.assertEqual(signed_row['source_sha256'],__import__('hashlib').sha256(signed.encode()).hexdigest())
        self.assertEqual(catalogue.prepare_catalogue_row(signed_row),signed_row,'repeat boundary retains exact identities')
        self.assertEqual(catalogue.prepare_catalogue_row(by_name['ordinary.gtfs.zip']),by_name['ordinary.gtfs.zip'])
        self.assertEqual(inputs[0]['source'],signed,'operational reconciliation input is not mutated')

    def test_access_review_recognizes_only_explicit_grant_structures(self):
        for url in ['https://operator.test/feed?token=value&key=value&apiKey=value',
                    'https://fixture.blob.core.windows.net/feed?sv=version&region=selector',
                    'https://operator.test/feed?sig=value&sv=value&se=value&sp=value&sr=value']:
            self.assertIsNone(catalogue.access_review_url(url))
        self.assertEqual(catalogue.access_review_url('https://fixture-user:fixture-password@operator.test/feed')['reason'],'embedded_url_credentials')

    def test_access_review_boundary_rejects_forged_identity_and_malformed_audit_metadata(self):
        source='https://fixture-user:fixture-password@operator.test/feed'
        for existing in ['invalid',[None],[{}],[{'url_sha256':'a'*64,'raw':'https://api.511.org/feed?api_key=fixture-secret'}]]:
            with self.subTest(existing_type=type(existing).__name__):
                row={'source':source,'source_sha256':'a'*64,'access_review':existing,'lineage':None}
                result=catalogue.prepare_catalogue_row(row)
                self.assertEqual(len(result['access_review']),1)
                self.assertEqual(result['source_sha256'],__import__('hashlib').sha256(source.encode()).hexdigest())
                self.assertEqual(catalogue.prepare_catalogue_row(result),result)
                for marker in ['fixture-user','fixture-password','fixture-secret']:
                    self.assertNotIn(marker,json.dumps(result))
        result=catalogue.prepare_catalogue_row({'source':source,'source_sha256':{},'lineage':3})
        self.assertEqual(len(result['access_review']),1)

    def test_long_signed_query_and_invalid_port_do_not_fail_open(self):
        long_name='fixture-sensitive-name-'+'x'*100
        query='sv=fixture-version&se=fixture-expiry&sp=rl&sr=c&sig=fixture-signature&'+long_name+'=value&'+'&'.join('p'+str(i)+'=value' for i in range(130))
        for authority in ['fixture.blob.core.windows.net','fixture.blob.core.windows.net:invalid']:
            source='https://'+authority+'/feed?'+query
            result=catalogue.prepare_catalogue_row({'source':source})
            self.assertEqual(len(result['access_review']),1)
            self.assertNotIn(long_name,json.dumps(result))
            self.assertNotIn('fixture-signature',json.dumps(result))
            self.assertEqual(catalogue.prepare_catalogue_row(result),result)

    def test_retained_access_reviews_are_source_bound_and_canonical(self):
        source='https://fixture-user:fixture-password@operator.test/feed?Mode=fixture-mode'
        prepared=catalogue.prepare_catalogue_row({'source':source})
        self.assertEqual(prepared['access_review'][0]['parameter_names'],['mode'])
        self.assertEqual(catalogue.prepare_catalogue_row(prepared),prepared)
        ordinary={'source':'https://operator.test/ordinary?rid=public-selector','access_review':prepared['access_review']}
        self.assertNotIn('access_review',catalogue.prepare_catalogue_row(ordinary),'unrelated audit does not pause an ordinary source')
        long_name='fixture-sensitive-name-'+'x'*100
        display='https://api.511.org/feed?api_key=%5Bredacted%5D&'+long_name+'=%5Bredacted%5D'
        existing={'source':display,'source_sha256':'a'*64,'access_review':[{
            'url':display,'url_sha256':'a'*64,'reason':'documented_api_access_key'}]}
        sanitized=catalogue.prepare_catalogue_row(existing)
        self.assertNotIn(long_name,json.dumps(sanitized))
        self.assertEqual(sanitized['source_sha256'],'a'*64)
        self.assertEqual(len(sanitized['access_review']),1)
        self.assertEqual(catalogue.prepare_catalogue_row(sanitized),sanitized)

    def test_source_lists_recover_missing_rail_feeds(self):
        older=[{'filename':'jp_tokyo-rail.gtfs.zip','country_code':'JP',
                'human_name':'Tokyo rail','source':'https://mkuran.pl/gtfs/tokyo/rail.zip',
                'spdx_license_identifier':'MIT'}]
        sources=[
            ('jp',{'name':'tokyo-rail','type':'http',
                   'url':'https://mkuran.pl/gtfs/tokyo/rail.zip',
                   'license':{'spdx-identifier':'MIT'}},'https://github.test/transitous/jp.json'),
            ('jp',{'name':'japan-rail','type':'http',
                   'url':'https://jbb.ghsq.de/gtfs/jp-jr.gtfs.zip'},
                    'https://github.test/transitous/jp.json'),
            ('jp',{'name':'live-alerts','type':'url','spec':'gtfs-rt','url':'https://operator.test/live'},
                    'https://github.test/transitous/jp.json')
        ]
        results,counts=catalogue.build_catalogue(older,sources,[])
        self.assertEqual([r['filename'] for r in results],
                         ['jp_japan-rail.gtfs.zip','jp_tokyo-rail.gtfs.zip'])
        self.assertEqual(counts['legacy_transitous_candidate_sources'],2)
        self.assertEqual(counts['non_schedule'],1)
        jr=results[0]
        self.assertEqual(jr['delivery'],'transitous')
        self.assertEqual(jr['source'],'https://jbb.ghsq.de/gtfs/jp-jr.gtfs.zip')
        self.assertEqual(jr['rights_evidence'],[])
        self.assertEqual(jr['lineage'][0]['url'],'https://github.test/transitous/jp.json')
        self.assertEqual(len(results[1]['lineage']),2)

    def test_mobility_crosswalk_url_overlap_and_extra_source(self):
        sources=[
            ('jp',{'name':'local-bus','type':'mobility-database','mdb-id':'jbda-123'},
             'https://github.test/transitous/jp.json'),
            ('be',{'name':'sncb','type':'http','url':'https://provider.test/rail.zip'},
             'https://github.test/transitous/be.json')]
        mobility=[
            {'data_type':'gtfs','id':'jbda-123','provider':'Town Bus',
             'location.country_code':'JP','urls.direct_download':'https://api.gtfs-data.jp/x.zip',
             'urls.license':'https://gtfs-data.jp/terms','status':'active'},
            {'data_type':'gtfs','id':'mdb-2','provider':'Belgian Rail',
             'location.country_code':'BE','urls.direct_download':'https://provider.test/rail.zip',
             'urls.license':'https://provider.test/terms'},
            {'data_type':'gtfs','id':'mdb-3','provider':'Regional Tram',
             'location.country_code':'DE','urls.direct_download':'https://operator.test/tram.zip',
             'urls.license':'https://operator.test/license'},
            {'data_type':'gtfs-rt','id':'real-time','provider':'Not GTFS schedule',
             'urls.direct_download':'https://operator.test/realtime.pb'}]
        results,cnt=catalogue.build_catalogue([],sources,mobility)
        self.assertEqual(len(results),3)
        self.assertEqual(cnt['overlap_mdb_id'],1)
        self.assertEqual(cnt['overlap_source_url'],1)
        self.assertEqual(cnt['mobility_gtfs'],3)
        bus=next(r for r in results if r['filename']=='jp_local-bus.gtfs.zip')
        self.assertEqual(bus['delivery'],'transitous')
        self.assertEqual(bus['source'],'https://api.gtfs-data.jp/x.zip')
        self.assertEqual(len(bus['lineage']),2)
        self.assertEqual(bus['rights_evidence'][0]['terms_url'],'https://gtfs-data.jp/terms')
        sncb=next(r for r in results if r['filename']=='be_sncb.gtfs.zip')
        self.assertEqual(len(sncb['lineage']),2)
        extra=next(r for r in results if r['filename']=='mdb_mdb-3.gtfs.zip')
        self.assertEqual(extra['delivery'],'direct')
        self.assertEqual(extra['country_code'],'DE')

    def test_denial_attributes_and_url_only_terms(self):
        rows=[
            {'filename':'first.gtfs.zip','rights_evidence':[{
                'origin':'operator','reference':'https://example.test/terms',
                'spdx':'CC-BY-ND-4.0','terms_url':'https://example.test/terms',
                'restrictions':{}}]},
            {'filename':'second.gtfs.zip','rights_evidence':[{
                'origin':'operator','reference':'https://example.test/terms',
                'spdx':'','terms_url':'https://example.test/terms',
                'restrictions':{'redistribution_allowed':'no','create_derived_product':'yes'}}]},
            {'filename':'third.gtfs.zip','rights_evidence':[{
                'origin':'operator','reference':'https://example.test/terms',
                'spdx':'','terms_url':'https://example.test/terms',
                'restrictions':{'create_derived_product':'no'}}]}
        ]
        self.assertEqual(catalogue.usage_rights(rows[0])['prohibitions'],[],
                         'ND does not automatically forbid factual timetable analysis')
        self.assertEqual(catalogue.usage_rights(rows[1])['prohibitions'],[],
                         'no raw redistribution need not prohibit an attributed summary')
        self.assertEqual(catalogue.usage_rights(rows[2])['prohibitions'],[],
                         'a generic ban on republishing derived datasets is not a ban on use')
        reviewed={'rights_evidence':[{'origin':'source-specific-reviewed-rule',
                 'terms_url':'https://example.test/explicit-operator-rule',
                 'restrictions':{'prohibit_frequency_use':True}}]}
        self.assertEqual(len(catalogue.usage_rights(reviewed)['prohibitions']),1)
        unreviewed={'rights_evidence':[{'origin':'mobility-database',
                 'terms_url':'https://example.test/terms',
                 'restrictions':{'prohibit_frequency_use':True}}]}
        self.assertEqual(catalogue.usage_rights(unreviewed)['prohibitions'],[],
                         'unverified catalogue flags cannot exclude feeds')
        self.assertEqual(catalogue.usage_rights({'license_url':'https://example.test/terms'})['state'],'linked')
        self.assertEqual(catalogue.usage_rights({})['state'],'not_provided')

    def test_cli_fixture_reads_all_sources_with_pinned_provenance(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d); (path/'feeds').mkdir()
            (path/'license.json').write_text('[]')
            (path/'feeds'/'jp.json').write_text(json.dumps({'maintainers':[],
                'sources':[{'name':'japan-rail','type':'http','url':'https://provider.test/rail.zip'}]}))
            (path/'mobility.csv').write_text('id,data_type,provider,location.country_code,urls.direct_download,urls.license\n'
                'regional-001,gtfs,Rail,BE,https://provider.test/be.zip,https://provider.test/terms\n')
            from unittest.mock import patch
            import sys
            with patch.object(sys,'argv',['frequency_catalogue.py',
                '--licences',str(path/'license.json'),'--feeds-directory',str(path/'feeds'),
                '--mobility-csv',str(path/'mobility.csv'),'--transitous-ref','0123456789abcdef0123456789abcdef01234567',
                '--output',str(path/'combined.json'),'--report',str(path/'report.json')]):
                catalogue.main()
            got=json.loads((path/'combined.json').read_text())
            report=json.loads((path/'report.json').read_text())
            self.assertEqual(len(got),2)
            self.assertEqual(report['counts']['merged_entries'],2)
            self.assertIn('0123456789abcdef0123456789abcdef01234567',got[0]['lineage'][0]['url'])
            self.assertEqual(got[1]['delivery'],'direct')




class GTFSJapanTerms(unittest.TestCase):
    source = 'https://api.gtfs-data.jp/v2/organizations/Example/feeds/F-1/files/feed.zip'
    record = {'organization_id':'Example', 'feed_id':'F-1', 'feed_license':'CC BY 4.0',
              'feed_license_url':'https://creativecommons.org/licenses/by/4.0/deed.ja'}

    def test_same_name_or_id_never_matches_another_producer(self):
        key = catalogue.gtfs_jp_key
        self.assertEqual(key(self.source+'?rid=123'), ('Example','F-1'))
        self.assertEqual(key(self.source.replace('Example','example')), ('example','F-1'))
        for url in (None, 43, self.source.replace('https:', 'http:'),
                    self.source.replace('/Example/', '/../'), self.source.replace('F-1','F%2F1'),
                    self.source.replace('api.', 'name@api.'), self.source.replace('.jp/', '.jp.example.org/'),
                    self.source.replace('/files/feed.zip','/realtime'), self.source+'/other'):
            self.assertIsNone(key(url))

    def test_publisher_evidence_is_independent_of_body_order_and_preserves_contradictions(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'registry'
            path.write_text(json.dumps({'code':200,'body':[
                {**self.record,'feed_memo':'not-public','organization_email':'not-public',
                 'feed_src_gtfs_current_url':'https://not-public.invalid/never'},
                {**self.record,'organization_id':'Other','feed_license':'CC0 1.0',
                 'feed_license_url':'https://creativecommons.org/publicdomain/zero/1.0/deed.ja'}]}))
            rows=[{'source':self.source+'?rid=1', 'rights_evidence':[
                catalogue.licence_evidence({'spdx_identifier':'CC0-1.0'}, 'fixture','https://example.org')]},
                {'source':self.source.replace('Example','Other')},
                {'source':self.source.replace('Example','Missing')},
                {'source':'https://example.org/F-1','lineage':[{'source':self.source}]}]
            counts={}
            self.assertEqual(catalogue.add_gtfs_jp_terms(rows,path,counts),hashlib.sha256(path.read_bytes()).hexdigest())
            self.assertEqual(counts['gtfs_jp_matched'],2)
            self.assertEqual(counts['gtfs_jp_unmatched'],1)
            self.assertEqual(counts['with_terms_evidence'],2)
            self.assertNotIn('gtfs_jp_terms', rows[3])
            self.assertNotIn('not-public',json.dumps(rows))
            first=catalogue.usage_rights(rows[0])
            self.assertTrue(first['conflicting_spdx'])
            self.assertEqual(first['prohibitions'],[])
            self.assertEqual(first['evidence'][1]['origin'],'gtfs-data.jp')
            self.assertEqual(first['evidence'][1]['reference'],'https://api.gtfs-data.jp/v2/feeds')
            self.assertEqual(first['terms_urls'],[self.record['feed_license_url']])
            self.assertEqual(catalogue.usage_rights(rows[1])['spdx_identifiers'],['CC0-1.0'])
            self.assertEqual(catalogue.usage_rights(rows[2])['state'],'not_provided')

    def test_conflicts_and_missing_or_unsafe_terms_do_not_invent_a_version_or_an_exclusion(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'registry'
            for records,state,spdx in [
                ([self.record,{**self.record,'feed_license':'CC0 1.0'}], 'ambiguous', []),
                ([{**self.record,'feed_license':'CC-BY','feed_license_url':'https://city.test/terms'}], 'matched', []),
                ([{**self.record,'feed_license':'CC BY 2.1 JP','feed_license_url':None}], 'matched', ['CC-BY-2.1-JP']),
                ([{**self.record,'feed_license':{},'feed_license_url':'https://name@example.test/'}], 'terms_missing', []),
                ([{**self.record,'feed_license':None,'feed_license_url':'https://city.test/t?k=value'}], 'terms_missing', [])]:
                for order in (records, list(reversed(records))):
                    path.write_text(json.dumps({'code':200,'body':order}))
                    row={'source':self.source}
                    catalogue.add_gtfs_jp_terms([row],path,{})
                    self.assertEqual(row['gtfs_jp_terms'],state)
                    rights=catalogue.usage_rights(row)
                    self.assertEqual(rights['spdx_identifiers'],spdx)
                    self.assertEqual(rights['prohibitions'],[])
                    self.assertNotIn('example.test', json.dumps(row))
                    if state=='matched' and not spdx:self.assertEqual(rights['terms_urls'],['https://city.test/terms'])

    def test_outage_and_invalid_or_oversize_metadata_keep_existing_rights_and_acquisition(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'missing'
            for data in (None,b'{',b'[]',b'{"code":429}',b'{"code":200,"body":[]}',
                         b'{"code":200,"body":[null,{}]}',b' '*(catalogue.GTFS_JP_LIMIT+1)):
                if data is not None:path.write_bytes(data)
                row={'source':self.source,'license_url':'https://publisher.test/terms'}
                counts={}
                self.assertIsNone(catalogue.add_gtfs_jp_terms([row],path,counts))
                self.assertEqual(counts['gtfs_jp_unavailable'],1)
                self.assertEqual(row['gtfs_jp_terms'],'unverified')
                self.assertEqual(row['source'],self.source)
                self.assertEqual(catalogue.usage_rights(row)['terms_urls'],[row['license_url']])


class ReferenceResolution(unittest.TestCase):
    PIN = 'a' * 40

    def index(self, feeds):
        return {'ref': self.PIN, 'state': 'available', 'reason': '', 'sha256': 'b' * 64,
            'files': {}, 'by_id': {f['id']: [{'feed': f, 'url': 'https://github.test/' + self.PIN + '/feeds/example.json',
                'pointer': '/feeds/' + str(i), 'blob_sha': 'c' * 40}] for i, f in enumerate(feeds)}}

    def reference(self, name, ident, **extra):
        return ('xx', {'name': name, 'type': 'transitland-atlas', 'transitland-atlas-id': ident, **extra},
                'https://github.test/' + self.PIN + '/feeds/xx.json')

    def build(self, definitions, feeds, licences=(), mobility=()):
        context = catalogue.publication.Context(catalogue.publication.build_index(catalogue.publication.encoded(list(licences)), catalogue.catalogue_sources(self.PIN)[0]))
        return catalogue.build_catalogue(list(licences), definitions, list(mobility), self.PIN, self.index(feeds), publication_context=context)[0]

    def test_burlington_and_milwaukee_static_rt_groups_keep_all_declarations(self):
        for name in ['Burlington-Transit', 'milwaukee']:
            with self.subTest(name=name):
                rows = self.build([self.reference(name, 'static', skip=True), self.reference(name, 'rt', skip=True)], [
                    {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': 'https://operator.test/rail.zip'}},
                    {'id': 'rt', 'spec': 'gtfs-rt', 'urls': {'realtime_trip_updates': 'https://operator.test/rt'}}])
                self.assertEqual(len(rows), 1)
                row = rows[0]; v = row['source_resolution']
                self.assertEqual(row['filename'], 'xx_' + name + '.gtfs.zip')
                self.assertEqual(row['source'], 'https://operator.test/rail.zip')
                self.assertEqual(v['state'], 'schedule'); self.assertIsNone(v['processed_filename'])
                self.assertEqual([d['reference_id'] for d in v['declarations']], ['static', 'rt'])
                self.assertEqual(v['specs'], ['gtfs', 'gtfs-rt'])
                self.assertEqual(v['identity_state'], 'static_with_companions')
                self.assertEqual([x['source'] for x in row['lineage'] if x.get('source')], ['https://operator.test/rail.zip'])

    def test_transit_rt_authorization_is_held_separately_from_static(self):
        rows = self.build([self.reference('TransIt', 'static', skip=True), self.reference('TransIt', 'rt', skip=True)], [
            {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': 'https://operator.test/rail.zip'}},
            {'id': 'rt', 'spec': 'gtfs-rt', 'authorization': {'type': 'header', 'param_name': 'Authorization', 'secret': 'fixture-do-not-copy'},
             'urls': {'realtime_trip_updates': 'https://operator.test/rt'}}])
        row = rows[0]; self.assertEqual(row['source_resolution']['state'], 'schedule')
        self.assertEqual(row['source_resolution']['declarations'][1]['resolution']['state'], 'authorization_required')
        self.assertNotIn('fixture-do-not-copy', json.dumps(rows)); self.assertNotIn('access_review', row)
        self.assertEqual(row['source'], 'https://operator.test/rail.zip')

    def test_slobozia_two_distinct_gbfs_references_are_not_silently_merged(self):
        rows = self.build([self.reference('Slobozia-Bike-City', x) for x in ['buzau', 'slobozia']], [
            {'id': x, 'spec': 'gbfs', 'urls': {'gbfs_auto_discovery': 'https://operator.test/' + x}} for x in ['buzau', 'slobozia']])
        v = rows[0]['source_resolution']; self.assertEqual(v['state'], 'non_timetable_format')
        self.assertEqual(v['identity_state'], 'multiple_declarations'); self.assertEqual(len(v['declarations']), 2)
        self.assertIsNone(v['processed_filename']); self.assertFalse(rows[0]['source'])

    def test_gbfs_name_hint_never_disables_verified_static_rail(self):
        row = self.build([self.reference('rail-gbfs', 'static')], [
            {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': 'https://operator.test/rail.zip'}}])[0]
        self.assertEqual(row['source_resolution']['state'], 'schedule')
        self.assertEqual(row['source_resolution']['processed_filename'], row['filename'])

    def test_unknown_companion_is_not_a_non_timetable_only_result(self):
        row = self.build([self.reference('mixed', 'known'), self.reference('mixed', 'unknown')], [
            {'id': 'known', 'spec': 'gbfs', 'urls': {'gbfs_auto_discovery': 'https://operator.test/gbfs'}}])[0]
        self.assertEqual(row['source_resolution']['state'], 'unresolved')
        self.assertEqual(row['source_resolution']['declarations'][1]['resolution']['state'], 'missing_reference')

    def test_multiple_static_sources_are_ambiguous_and_order_independent(self):
        definitions = [self.reference('same', x) for x in ['one', 'two']]
        feeds = [{'id': x, 'spec': 'gtfs', 'urls': {'static_current': 'https://operator.test/' + x}} for x in ['one', 'two']]
        values = []
        for order in [definitions, list(reversed(definitions))]:
            row = self.build(order, feeds)[0]
            self.assertEqual(row['source_resolution']['state'], 'ambiguous')
            self.assertFalse(row['source']); self.assertIsNone(row['source_resolution']['processed_filename'])
            values.append(sorted(d['id'] for d in row['source_resolution']['declarations']))
        self.assertEqual(*values)

    def test_duplicate_identity_options_conflict_but_identical_occurrences_survive(self):
        feed = {'id': 'one', 'spec': 'gtfs', 'urls': {'static_current': 'https://operator.test/feed'}}
        first = self.reference('same', 'one')
        row = self.build([first, first], [feed])[0]
        self.assertEqual(row['source_resolution']['state'], 'schedule')
        self.assertEqual(len(row['source_resolution']['declarations']), 2)
        row = self.build([first, self.reference('same', 'one', skip=True)], [feed])[0]
        self.assertEqual(row['source_resolution']['state'], 'ambiguous')

    def test_legacy_rt_label_precedence_is_narrow_and_explicit(self):
        for roles in [{'realtime_trip_updates': 'https://operator.test/rt'},
                      {'realtime_vehicle_positions': 'https://operator.test/rt', 'realtime_alerts': 'https://operator.test/alerts'}]:
            row = self.build([self.reference('rt', 'legacy')], [{'id': 'legacy', 'spec': 'gtfs', 'urls': roles}])[0]
            r = row['source_resolution']['declarations'][0]['resolution']
            self.assertEqual(r['metadata_spec'], 'gtfs'); self.assertEqual(r['specs'], ['gtfs-rt'])
            self.assertEqual(r['spec_precedence'], 'endpoint_roles_legacy_rt_label')
            self.assertTrue(r['metadata_spec_mismatch']); self.assertEqual(row['source_resolution']['state'], 'non_timetable_format')
        for declared, roles in [('gbfs', {'static_current': 'https://operator.test/feed'}),
                                ('gtfs-rt', {'static_current': 'https://operator.test/feed'}),
                                ('gtfs', {'gbfs_auto_discovery': 'https://operator.test/gbfs'})]:
            row = self.build([self.reference('conflict', 'c')], [{'id': 'c', 'spec': declared, 'urls': roles}])[0]
            self.assertEqual(row['source_resolution']['state'], 'ambiguous')
            self.assertFalse(row['source']); self.assertIsNone(row['source_resolution']['processed_filename'])

    def test_independent_published_static_survives_missing_current_reference_endpoint(self):
        row = self.build([self.reference('rail', 'old')], [{'id': 'old', 'spec': 'gtfs', 'urls': {'static_historic': ['https://operator.test/old']}}],
            licences=[{'filename': 'xx_rail.gtfs.zip', 'source': 'https://operator.test/known'}])[0]
        self.assertEqual(row['source_resolution']['state'], 'schedule')
        self.assertIsNone(row['source_resolution']['selected_static_declaration'])
        self.assertTrue(row['source_resolution']['companion_resolution_incomplete'])
        self.assertEqual(row['source'], 'https://operator.test/known')
        self.assertEqual(row['source_resolution']['processed_basis'], 'published_gtfs_record')

    def test_exact_original_alias_preserves_existing_owner_and_legacy_row(self):
        definitions = [self.reference('reference', 'f', skip=True)]
        feeds = [{'id': 'f', 'spec': 'gtfs', 'urls': {'static_current': 'https://operator.test/feed?q=first'}}]
        mobility = [{'id': 'owner', 'data_type': 'gtfs', 'urls.direct_download': 'https://operator.test/feed?q=first'}]
        rows = self.build(definitions, feeds, mobility=mobility)
        self.assertEqual(len(rows), 2)
        by_name = {r['filename']: r for r in rows}
        owner = by_name['mdb_owner.gtfs.zip']; ref = by_name['xx_reference.gtfs.zip']
        self.assertNotIn('source_resolution', owner)
        self.assertEqual(ref['source_resolution']['acquisition_alias_of'], 'mdb_owner')
        self.assertEqual(ref['source_resolution']['alias_source_sha256'], __import__('hashlib').sha256(owner['source'].encode()).hexdigest())
        mobility[0]['urls.direct_download'] = 'https://operator.test/feed?q=second'
        rows = self.build(definitions, feeds, mobility=mobility)
        self.assertIsNone(next(r for r in rows if r['filename'].startswith('xx_'))['source_resolution']['acquisition_alias_of'])

    def test_overrides_and_access_material_are_not_silently_stripped(self):
        row = self.build([self.reference('gbfs', 'g', **{'url-override': 'https://override.test/gbfs'})], [
            {'id': 'g', 'spec': 'gbfs', 'urls': {'gbfs_auto_discovery': 'https://operator.test/gbfs'}}])[0]
        endpoint = row['source_resolution']['declarations'][0]['resolution']['endpoints'][0]
        self.assertEqual(endpoint['url'], 'https://override.test/gbfs'); self.assertEqual(endpoint['declared_url'], 'https://operator.test/gbfs')
        row = self.build([self.reference('held', 's', **{'api-key': 'fixture-secret-key', 'url-override': 'AGE-ENCRYPTED:fixture-secret'})], [
            {'id': 's', 'spec': 'gtfs', 'urls': {'static_current': 'https://operator.test/static'}}])[0]
        self.assertEqual(row['source_resolution']['state'], 'unresolved')
        self.assertNotIn('fixture-secret', json.dumps(row))

    def test_security_sensitive_transport_options_are_not_mislabelled_or_applied(self):
        row = self.build([self.reference('transport', 'static', **{'http-options': {'ignore-tls-errors': True}})], [
            {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': 'https://operator.test/rail.zip'}}])[0]
        declaration = row['source_resolution']['declarations'][0]
        self.assertEqual(declaration['resolution']['state'], 'transport_options_required')
        self.assertEqual(declaration['resolution']['specs'], ['gtfs'])
        self.assertEqual(declaration['resolution']['unsupported_options'], ['http-options'])
        self.assertEqual(declaration['resolution']['endpoints'][0]['access_state'], 'review_required')
        self.assertNotIn('authorization', declaration['resolution']['endpoints'][0])
        self.assertNotIn('ignore-tls-errors', json.dumps(row))
        self.assertEqual(row['source_resolution']['state'], 'unresolved')
        self.assertFalse(row['source'])

    def test_explicit_rt_missing_companion_keeps_unique_static_primary(self):
        row = self.build([self.reference('rail', 'static', skip=True), self.reference('rail', 'missing', spec='gtfs-rt')], [
            {'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': 'https://operator.test/rail.zip'}}])[0]
        self.assertEqual(row['source_resolution']['state'], 'schedule')
        self.assertEqual(row['source'], 'https://operator.test/rail.zip')
        self.assertEqual(row['source_resolution']['declarations'][1]['resolution']['state'], 'missing_reference')
        self.assertTrue(row['source_resolution']['companion_resolution_incomplete'])

    def test_distinct_ordinary_candidate_prevents_whole_row_alias(self):
        ordinary = ('xx', {'name': 'rail', 'type': 'http', 'url': 'https://independent.test/rail.zip'}, 'https://github.test/pin/xx.json')
        definitions = [ordinary, self.reference('rail', 'static', skip=True)]
        feeds = [{'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': 'https://owner.test/shared.zip'}}]
        rows = self.build(definitions, feeds, mobility=[{'id': 'owner', 'data_type': 'gtfs', 'urls.direct_download': 'https://owner.test/shared.zip'}])
        row = next(r for r in rows if r['filename'] == 'xx_rail.gtfs.zip')
        self.assertEqual(row['source_resolution']['state'], 'schedule')
        self.assertEqual(row['source'], 'https://independent.test/rail.zip')
        self.assertIsNone(row['source_resolution']['acquisition_alias_of'])
        self.assertEqual(row['source_resolution']['processed_filename'], row['filename'])

    def test_mobility_declared_format_disagreements_are_retained(self):
        for declared in ['gtfs', 'gtfs-rt']:
            definition = ('xx', {'name': 'mismatch', 'type': 'mobility-database', 'mdb-id': 'known', 'spec': declared}, 'https://github.test/pin/xx.json')
            licence = [{'filename': 'xx_mismatch.gtfs.zip', 'source': 'https://known.test/static'}] if declared == 'gtfs-rt' else []
            context = catalogue.publication.Context(catalogue.publication.build_index(catalogue.publication.encoded(licence), catalogue.catalogue_sources(self.PIN)[0]))
            rows = catalogue.build_catalogue(licence, [definition], [{'id': 'known', 'data_type': 'gbfs', 'urls.direct_download': 'https://operator.test/gbfs'}], self.PIN, publication_context=context)[0]
            resolution = rows[0]['source_resolution']
            self.assertEqual(resolution['declarations'][0]['resolution']['state'], 'conflicting_reference')
            self.assertEqual(resolution['state'], 'schedule' if licence else 'ambiguous')
            self.assertNotEqual(rows[0]['source'], 'https://operator.test/gbfs')

    def test_existing_access_hold_stays_byte_equivalent(self):
        signed = 'https://fixture-user:fixture-pass@operator.test/rail'
        licences = [{'filename': 'xx_held.gtfs.zip', 'source': signed}]
        definitions = [self.reference('held', 'static')]
        old = catalogue.build_catalogue(licences, definitions, [], self.PIN)[0][0]
        new = self.build(definitions, [{'id': 'static', 'spec': 'gtfs', 'urls': {'static_current': 'https://public.test/feed'}}], licences=licences)[0]
        self.assertEqual(new, old); self.assertNotIn('source_resolution', new)

    def test_reference_index_limits_duplicates_and_corruption_are_explicit(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.assertEqual(catalogue.references.read_transitland(root, self.PIN)['state'], 'unavailable')
            path = root/'one.json'; feed = {'id': 'same', 'spec': 'gtfs', 'urls': {'static_current': 'https://operator.test/feed'}}
            path.write_text(json.dumps({'feeds': [feed, feed]}))
            index = catalogue.references.read_transitland(root, self.PIN)
            self.assertEqual(len(index['by_id']['same']), 2)
            rows = catalogue.build_catalogue([], [self.reference('same', 'same')], [], self.PIN, index)[0]
            self.assertEqual(rows[0]['source_resolution']['state'], 'ambiguous')
            for field, limit in [('MAX_FILE_BYTES', 4), ('MAX_TOTAL_BYTES', 4), ('MAX_RECORDS', 1), ('MAX_RECORD_BYTES', 4), ('MAX_FILES', 0)]:
                with patch.object(catalogue.references, field, limit):
                    value = catalogue.references.read_transitland(root, self.PIN)
                    self.assertEqual(value['state'], 'unavailable'); self.assertIsNone(value['sha256']); self.assertEqual(value['by_id'], {})
            path.write_text('{ malformed fixture-private-body')
            value = catalogue.references.read_transitland(root, self.PIN)
            self.assertEqual(value['state'], 'unavailable'); self.assertNotIn('fixture-private-body', json.dumps(value))

    def test_unavailable_index_never_guesses_reference_type_or_drops_rows(self):
        for index in [None, catalogue.references.unavailable(self.PIN, 'metadata_unavailable')]:
            rows = catalogue.build_catalogue([], [self.reference('rail', 'unknown')], [], self.PIN, index)[0]
            self.assertEqual(len(rows), 1); self.assertEqual(rows[0]['source_resolution']['state'], 'unresolved')
            self.assertIsNone(rows[0]['source_resolution']['processed_filename'])

    def test_mobility_reference_resolves_exact_type_without_gtfs_default(self):
        for datatype, expected in [('gtfs', 'schedule'), ('gtfs-rt', 'non_timetable_format'), ('gbfs', 'non_timetable_format')]:
            definition = ('xx', {'name': 'source', 'type': 'mobility-database', 'mdb-id': 'known'}, 'https://github.test/feeds/xx.json')
            rows = catalogue.build_catalogue([], [definition], [{'id': 'known', 'data_type': datatype, 'urls.direct_download': 'https://operator.test/feed'}], self.PIN)[0]
            self.assertEqual(rows[0]['source_resolution']['state'], expected)


class RegionalRecovery(unittest.TestCase):
    old, current, later = 'a'*40, 'b'*40, 'c'*40
    source = b'{"sources":[{"name":"rail","url":"https://example.test/rail.zip"}]}'
    fixed = b'{"sources":[{"name":"new"}]}'

    def setUp(self):
        from unittest.mock import patch
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.files = {'is.json':self.source, 'za.json':self.source}
        for name in self.files:
            (self.root/name).write_bytes(self.fixed)
        self.snapshots = {self.old:(100, self.files)}
        self.manifest = self.published(self.old, self.files)
        self.checked = 300
        regional = catalogue.regional
        def stub(target, key, fn):
            pending = patch.object(target, key, side_effect=fn)
            self.addCleanup(pending.stop)
            return pending.start()
        self.release = stub(regional, 'release_manifest', lambda _: json.dumps(self.manifest).encode())
        self.checkout = stub(regional, 'snapshot', lambda ref,_: self.snapshots[ref])
        stub(regional.time, 'time', lambda: self.checked)

    def published(self, ref, files, proof=None):
        origin = {'schema':2,'kind':'reconciled','transitous_ref':ref,
            'publication_context':{'state':'verified','index_sha256':'3'*64},
            'sources':catalogue.catalogue_sources(ref),
            'input_sha256':{'transitous_feeds':catalogue.regional.feeds_digest(
                {key:catalogue.regional.sha(value) for key,value in files.items()}),
                'transitous_licences':'9'*64}}
        if proof:
            origin['regional_recovery'] = proof
        return {'schema':3,'catalogue_provenance':origin,'catalogue_entries':2,'catalogue_sha256':'4'*64}

    def read(self, ref=None):
        hashes, files, receipt = {}, {}, {}
        sources = list(catalogue.read_transitous(self.root, ref or self.current, hashes, files, receipt))
        return sources, hashes, files, receipt

    def test_only_invalid_regions_can_take_verified_previous_bytes(self):
        for bad in (b'{"sources": [', b'\xff', b'{}', b'{"sources":[null]}',
                    b'{"sources":[],"sources":[]}', b'{"sources":[{"bad":NaN}]}', b'{"sources":[{"bad":1e999}]}'):
            with self.subTest(rejected=bad):
                (self.root/'za.json').write_bytes(bad)
                sources, hashes, files, receipt = self.read()
                self.assertEqual([s[1]['name'] for s in sources], ['new','rail'])
                self.assertIn(self.current, sources[0][2])
                self.assertIn(self.old, sources[1][2])
                self.assertEqual(len(files), 2)
                self.assertEqual(files[sources[1][2]]['file_sha256'], hashes['za.json'])
                self.assertEqual(receipt['regions'], [{'file':'za.json',
                    'rejected_sha256':catalogue.regional.sha(bad), 'retained_ref':self.old,
                    'retained_sha256':catalogue.regional.sha(self.source), 'retained_at':100, 'age_seconds':200}])
                rows, _ = catalogue.build_catalogue([], sources, [], self.current, definition_metadata=files)
                self.assertEqual(rows[1]['catalogue_url'], catalogue.catalogue_sources(self.old)[1])
                self.assertEqual(rows[1]['lineage'][0]['url'], sources[1][2])
        self.release.reset_mock()
        (self.root/'za.json').write_bytes(self.fixed)
        self.assertFalse(self.read()[3])
        (self.root/'za.json').write_bytes(b'{"sources":[]}')
        self.assertEqual(len(self.read()[0]), 1)
        self.release.assert_not_called()

    def test_consecutive_different_breakages_keep_original_date_and_mixed_digest(self):
        (self.root/'za.json').write_bytes(b'not json')
        receipt = self.read()[3]
        self.snapshots[self.current] = (280, {'is.json':self.fixed, 'za.json':b'not json'})
        self.manifest = self.published(self.current, {'is.json':self.fixed,'za.json':self.source}, receipt)
        self.checked = 500
        (self.root/'za.json').write_bytes(b'{"sources":1}')
        (self.root/'is.json').write_bytes(b'{"sources":2}')
        sources, _, _, second = self.read(self.later)
        self.assertEqual([row['age_seconds'] for row in second['regions']], [220,400])
        self.assertEqual([row['retained_ref'] for row in second['regions']], [self.current,self.old])
        self.assertEqual([row[1]['name'] for row in sources], ['new','rail'])
        self.snapshots[self.old] = (100, {'za.json':self.fixed})
        with self.assertRaisesRegex(ValueError, 'No verified'):
            self.read(self.later)

    def test_missing_or_unverifiable_sources_block_the_entire_publication(self):
        (self.root/'za.json').write_bytes(b'{"private":2}')
        for what in ('publication', 'missing', 'changed', 'invalid', 'time', 'unknown'):
            with self.subTest(what=what):
                self.manifest = self.published(self.old, self.files)
                self.snapshots[self.old] = (100,self.files)
                if what == 'publication':
                    self.manifest['catalogue_provenance']['publication_context']['state'] = 'unverified'
                if what == 'missing':
                    self.manifest = self.published(self.old, {'is.json':self.source})
                    self.snapshots[self.old] = (100,{'is.json':self.source})
                if what == 'changed':
                    self.snapshots[self.old] = (100,{**self.files, 'is.json':self.fixed})
                if what == 'invalid':
                    corrupted = {**self.files,'za.json':b'{"private":3}'}
                    self.snapshots[self.old] = (100,corrupted)
                    self.manifest = self.published(self.old,corrupted)
                if what == 'time':
                    self.snapshots[self.old] = (501,self.files)
                if what == 'unknown':
                    self.manifest = {}
                with self.assertRaises(ValueError) as error:
                    self.read()
                self.assertNotIn('private',str(error.exception))
        (self.root/'za.json').rename(self.root/'bad\nname.json')
        self.release.reset_mock()
        with self.assertRaises(ValueError):
            self.read()
        self.release.assert_not_called()


class PublishedRegionalEvidence(unittest.TestCase):
    def test_prior_asset_requires_main_and_exact_stored_bytes(self):
        import os
        from unittest.mock import patch
        regional = catalogue.regional
        contents = b'{"schema":3}'
        asset = {'id':123,'state':'uploaded','name':'manifest.json','size':len(contents),
                 'digest':'sha256:'+regional.sha(contents)}
        def fetch(*items):
            with patch.object(regional.subprocess, 'check_output', side_effect=items):
                return regional.release_manifest(catalogue.publication.parsed)
        release = json.dumps({'assets':[asset],'draft':False,'tag_name':'service-frequency-data'}).encode()
        with patch.dict(os.environ, GITHUB_REF='refs/heads/main', GITHUB_REPOSITORY='test/atlas'):
            self.assertEqual(fetch(release,contents), contents)
            with self.assertRaises(ValueError):
                fetch(release,b'{"schema":2}')
            with self.assertRaises(ValueError):
                fetch(release,contents[:-1])
        with patch.dict(os.environ, GITHUB_REF='refs/heads/other', GITHUB_REPOSITORY='test/atlas'):
            with self.assertRaises(ValueError):
                fetch()


if __name__ == '__main__':
    unittest.main()
