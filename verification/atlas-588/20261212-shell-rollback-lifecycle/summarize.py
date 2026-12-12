from pathlib import Path
import json

runs=[]
for path in sorted(Path('.').glob('*.json.timeline.json')):
    t=json.loads(path.read_text())
    e=t['timeline']
    output=Path(path.name.removesuffix('.timeline.json'))
    success=output.exists()
    baseline=e[0]['at']
    finish=next((x for x in reversed(e) if x['kind']=='switch-complete' and x['phase']=='old'),None)
    begin=next((x for x in e if x['kind']=='switch-begin' and x['phase']=='old'),None)
    responses=[x for x in e if x['kind']=='script-response']
    rollback_responses=[{'ms':x['at']-begin['at'],'chosen':x['decision'],'atDelivery':x['releaseState'],'bodySha256':x['sha']} for x in responses if begin and x['at']>=begin['at']]
    stages={id:sorted({x['status'] for x in e if x['kind']=='cdp-version' and x['id']==id}) for id in sorted({x['id'] for x in e if x['kind']=='cdp-version'})}
    runs.append({'run':output.name,'https':t.get('tls',False),'staged':t['variant'],'held':t['withHold'],'suppressRegister':t['noAuto'],'ok':success,'autoInvocations':sum(x['kind']=='page-register-auto' for x in e),
                 'rollbackMs':finish['at']-begin['at'] if finish and begin else None,'rollbackResponses':rollback_responses,
                 'rollbackUpdateResolvingWithoutInstaller':any(x['kind']=='page-update-resolved' and begin and x['at']>=begin['at'] and not x['installing'] for x in e),
                 'workerStates':stages,'harnessErrors':[x['message'] for x in e if x['kind'] in ('harness-error','injected-first-ended')],
                 'matchingLazyWorkerBeforeAndAfter':success and all(json.loads(output.read_bytes())[key]['worker'] for key in ('retainedBy131','retainedBy130'))})
Path('summary.json').write_text(json.dumps(runs,ensure_ascii=False,indent=2)+'\n')
for run in runs:
 print(run['run'],run['ok'],run['autoInvocations'],run['rollbackMs'],[(x['ms'],x['chosen'],x['atDelivery']) for x in run['rollbackResponses']],run['harnessErrors'])
