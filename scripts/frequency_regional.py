"""Recover regional discovery from a verified timetable publication.

Only a rejected regional document uses this path. Never infer an edit, omit
the file, follow an unpinned branch or use previous eligibility decisions.
"""
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
import time

MAX_MANIFEST = 32 * 1024 * 1024
REPOSITORY = 'https://github.com/public-transport/transitous.git'
SHA = re.compile('[0-9a-f]{40}')
DIGEST = re.compile('[0-9a-f]{64}')
REGION = re.compile(r'[A-Za-z0-9_.-]{1,96}\.json')


def require(condition):
    if not condition:
        raise ValueError('Unverified prior Transitous regional source')


def matches(pattern, value):
    return isinstance(value, str) and pattern.fullmatch(value)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def feeds_digest(hashes):
    # Existing published identity includes every filename in sorted order.
    return sha(json.dumps(hashes, sort_keys=True, separators=(',', ':')).encode())


def validate(receipt, ref):
    """Only these public, bounded fields can reach the shards and manifest."""
    require(isinstance(receipt, dict) and set(receipt) ==
            {'schema', 'manifest_sha256', 'previous_ref', 'checked_at', 'regions'}
            and type(receipt['schema']) is int and receipt['schema'] == 1
            and matches(DIGEST, receipt['manifest_sha256']) and matches(SHA, receipt['previous_ref'])
            and type(receipt['checked_at']) is int and 0 < receipt['checked_at'] < 253402300800
            and isinstance(receipt['regions'], list) and receipt['regions'])
    last = ''
    for row in receipt['regions']:
        require(isinstance(row, dict) and set(row) ==
                {'file','rejected_sha256','retained_ref','retained_sha256','retained_at','age_seconds'}
                and matches(REGION, row['file']) and row['file'] > last
                and matches(SHA, row['retained_ref']) and row['retained_ref'] != ref
                and matches(DIGEST, row['rejected_sha256']) and matches(DIGEST, row['retained_sha256'])
                and row['rejected_sha256'] != row['retained_sha256']
                and type(row['retained_at']) is int and 0 < row['retained_at'] <= receipt['checked_at']
                and type(row['age_seconds']) is int and row['age_seconds'] == receipt['checked_at'] - row['retained_at'])
        last = row['file']
    return receipt


def release_manifest(parse):
    """Resolve a single asset id, then verify the bytes against its release digest."""
    repo = os.environ.get('GITHUB_REPOSITORY', '')
    require(re.fullmatch('[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repo) and
            os.environ.get('GITHUB_REF') == 'refs/heads/main')

    def api(endpoint, *args):
        return subprocess.check_output(['gh', 'api', f'repos/{repo}/releases/{endpoint}', *args],
                                       timeout=90, stderr=subprocess.DEVNULL)

    release = parse(api('tags/service-frequency-data'))
    require(release['tag_name'] == 'service-frequency-data' and release['draft'] is False)
    assets = [item for item in release['assets'] if item['name'] == 'manifest.json']
    require(len(assets) == 1)
    asset = assets[0]
    require(type(asset['id']) is int and asset['id'] > 0 and asset['state'] == 'uploaded'
            and type(asset['size']) is int and 0 < asset['size'] <= MAX_MANIFEST)
    data = api('assets/' + str(asset['id']), '-H', 'Accept: application/octet-stream')
    require(len(data) == asset['size'] and 'sha256:' + sha(data) == asset['digest'])
    return data


def snapshot(ref, read_files):
    """Use the publication's exact commit. No paths or remotes from metadata."""
    require(matches(SHA, ref))
    env = {k:v for k,v in os.environ.items() if k not in ('GH_TOKEN','GITHUB_TOKEN')}
    env['GIT_TERMINAL_PROMPT'] = '0'
    with TemporaryDirectory() as work:
        def git(*args):
            return subprocess.check_output(['git', *args], cwd=work, env=env, timeout=120, stderr=subprocess.DEVNULL).strip()
        git('init','--quiet')
        git('remote','add','origin',REPOSITORY)
        git('sparse-checkout','set','feeds')
        git('fetch','--quiet','--depth=1','--filter=blob:none','--no-tags','origin',ref)
        git('checkout','--quiet','--detach',ref)
        require(git('rev-parse','HEAD') == ref.encode())
        folder = Path(work) / 'feeds'
        require(not folder.is_symlink())
        return int(git('show','-s','--format=%ct',ref)), dict(read_files(folder))


def replacements(rejected, ref, *, read_files, parse, sources):
    """Check the previous complete file set, including any previous retentions.

    A file retained on consecutive runs stays pinned to its original bytes
    and commit date. The recovery clock never starts over on a new failure.
    """
    require(rejected and all(matches(REGION, name) for name in rejected))
    try:
        raw = release_manifest(parse)
        manifest = parse(raw)
        origin = manifest['catalogue_provenance']
        prior = origin['transitous_ref']
        require(manifest['schema'] == 3 and matches(DIGEST, manifest['catalogue_sha256'])
                and manifest['catalogue_entries'] > 0 and origin['schema'] == 2 and origin['kind'] == 'reconciled'
                and origin['publication_context']['state'] == 'verified'
                and matches(DIGEST, origin['publication_context']['index_sha256'])
                and matches(SHA, prior) and origin['sources'][:3] == sources(prior))
        hashes = origin['input_sha256']
        require(matches(DIGEST, hashes['transitous_feeds']) and matches(DIGEST, hashes['transitous_licences']))
        previous_at, previous = snapshot(prior, read_files)
        digests = {name:sha(data) for name,data in previous.items()}
        retained = {}
        if 'regional_recovery' in origin:
            for row in validate(origin['regional_recovery'], prior)['regions']:
                name = row['file']
                require(digests.get(name) == row['rejected_sha256'])
                digests[name] = row['retained_sha256']
                retained[name] = row
        require(feeds_digest(digests) == hashes['transitous_feeds'])

        # Keep at most one earlier checkout in memory. Only files named by
        # the verified receipt may come from a commit before the last one.
        earlier = lru_cache(maxsize=1)(lambda revision: snapshot(revision, read_files))
        selected = {}
        checked = int(time.time())
        receipt = {'schema':1, 'manifest_sha256':sha(raw), 'previous_ref':prior,
                   'checked_at':checked, 'regions':[]}
        for name in sorted(rejected):
            selected_ref, stamp, files = prior, previous_at, previous
            if name in retained:
                selected_ref = retained[name]['retained_ref']
                stamp, files = earlier(selected_ref)
                require(stamp == retained[name]['retained_at'])
            require(name in files and sha(files[name]) == digests.get(name))
            selected[name] = (selected_ref, files[name])
            receipt['regions'].append({'file':name, 'rejected_sha256':rejected[name],
                'retained_ref':selected_ref, 'retained_sha256':digests[name],
                'retained_at':stamp, 'age_seconds':checked - stamp})
        return selected, validate(receipt, ref)
    except (OSError, ValueError, KeyError, TypeError, RecursionError, subprocess.SubprocessError):
        # A failed lookup must never turn into an empty region, stdout or
        # an exception containing untrusted upstream text.
        raise ValueError('No verified prior Transitous regional source. Keep the published timetable.') from None
