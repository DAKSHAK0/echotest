"""Smoke test for a fresh, local Compose demo with no paid agents configured."""
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
from pathlib import Path
import json, sys
root = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root))
from python.echotest import EchoTest
env = dict(line.split('=',1) for line in (root/'.env').read_text().splitlines() if '=' in line)
assert json.loads(env['AGENTS'].strip("'"))=={'lab':{'demo':True}}
client = EchoTest("http://127.0.0.1:3220", json.loads(env['API_USERS'].strip("'"))[0]['token'])
assert client.health()['ok']
suite=json.loads((root/'suite.json').read_text())
def submit(key):
    return client.submit(suite,key=key,repeat=2)['id']
a,b=str(uuid4()),str(uuid4())
with ThreadPoolExecutor(4) as pool:
    ids=list(pool.map(submit,[a,b,a,b]))
    assert len(set(ids))==2
    for job in pool.map(lambda i: client.wait(i,timeout=30,interval=0.25),set(ids)):
        assert job['state']=='blocked',job['state']
        assert job['report']['gate']['metrics']['passed']==6
        print(job['id'],job['state'],'6/8 passed, 2 repeats')
assert len([e for e in client.audit() if e['job'] in ids and e['action']=='submit'])==2
print('Two submissions across four requests, two gate decisions and two audit records')
