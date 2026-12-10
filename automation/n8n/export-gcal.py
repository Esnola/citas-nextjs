"""Static JSON artifact authoring only; does not execute application or JS code."""
from pathlib import Path
import json

root=Path(__file__).resolve().parent
shared=(root/"protocol.js.txt").read_text()
calendar=(root/"gcal.js.txt").read_text()
def code(name,body):
    return dict(id=name,name=name,type="n8n-nodes-base.code",typeVersion=2,
                parameters={"jsCode":shared+"\nconst p = protocol(require('crypto'));\n"+calendar+"\nconst cp = calendarProtocol(p);\n"+body})
def http(name,callback=False):
    return dict(id=name,name=name,type="n8n-nodes-base.httpRequest",typeVersion=4.2,
        retryOnFail=callback,maxTries=3,waitBetweenTries=1000,onError="continueRegularOutput",
        parameters=dict(method="POST",url="={{ $env.CITAS_INTERNAL_BASE_URL + $json.path }}",
            sendHeaders=True,specifyHeaders="json",jsonHeaders="={{ JSON.stringify($json.headers) }}",
            sendBody=True,contentType="raw",rawContentType="application/json",body="={{ $json.raw }}",
            options=dict(timeout=15000,redirect={"redirect":{"followRedirects":False}},
                response={"response":{"fullResponse":True,"responseFormat":"json"}})))
def iff(name,expression):
    return dict(id=name,name=name,type="n8n-nodes-base.if",typeVersion=2.2,
        parameters={"conditions":{"options":{"caseSensitive":True,"typeValidation":"strict","version":2},
        "conditions":[{"id":name,"leftValue":expression,"rightValue":True,
        "operator":{"type":"boolean","operation":"true","singleValue":True}}],"combinator":"and"},"options":{}})
d="$('Prepare calendar').first().json.d"
def native(name,operation):
    params={"resource":"event","operation":operation,"calendar":{"__rl":True,"mode":"id","value":"={{ "+d+".calendar.calendarId }}"}}
    if operation!="create": params["eventId"]="={{ "+d+".calendar.googleEventId }}"
    if operation in ("create","update"):
        params.update(useDefaultReminders=False,remindersUi={})
        fields={"summary":"={{ "+d+".summary }}","sendUpdates":"none"}
        if operation=="create":
            params.update(start="={{ "+d+".calendar.startsAt }}",end="={{ "+d+".calendar.endsAt }}")
            fields.update(id="={{ "+d+".calendar.googleEventId }}",visibility="private")
            params["additionalFields"]=fields
        else:
            fields.update(start="={{ "+d+".calendar.startsAt }}",end="={{ "+d+".calendar.endsAt }}")
            params["updateFields"]=fields
    else: params["options"]={"sendUpdates":"none"}
    return dict(id=name,name=name,type="n8n-nodes-base.googleCalendar",typeVersion=1.3,
        parameters=params,retryOnFail=False,onError="continueRegularOutput")
nodes=[
 dict(id="Calendar webhook",name="Calendar webhook",type="n8n-nodes-base.webhook",typeVersion=2,
      webhookId="citas-phase6-gcal",parameters={"httpMethod":"POST","path":"citas-gcal","responseMode":"responseNode","options":{"rawBody":True}}),
 code("Prepare calendar",r"""
if ($env.CITAS_GCAL_MIRROR_ENABLED !== 'true') throw new Error('CALENDAR_GATE_CLOSED');
if (!/^https:\/\/[^/?#]+$/.test($env.CITAS_INTERNAL_BASE_URL || '')) throw new Error('INTERNAL_HTTPS_ORIGIN_REQUIRED');
const origin = new URL($env.CITAS_INTERNAL_BASE_URL);
if (origin.username || origin.password) throw new Error('NO_URL_CREDENTIALS');
const input = $input.first();
let raw;
if (input.binary?.data) raw = await this.helpers.getBinaryDataBuffer(0, 'data');
else if (Buffer.isBuffer(input.json.body)) raw = input.json.body;
else if (input.json.body?.type === 'Buffer' && Array.isArray(input.json.body.data)) raw = Buffer.from(input.json.body.data);
else if (typeof input.json.body === 'string') raw = Buffer.from(input.json.body, 'utf8');
else throw new Error('RAW_BODY_REQUIRED');
const d = cp.dispatch(p.verify(raw,input.json.headers,'/webhook/citas-gcal',$env.CITAS_NEXT_TO_N8N_HMAC_SECRET));
return [{json:{d,...p.authorize(d,$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}}];
""".strip()),
 http("Authorize calendar"),
 iff("Calendar permitted","={{ !$json.error && $json.statusCode === 200 && $json.body?.decision === 'send' }}"),
 dict(id="Lookup Google event",name="Lookup Google event",type="n8n-nodes-base.httpRequest",typeVersion=4.2,
    retryOnFail=False,onError="continueRegularOutput",parameters={"method":"GET",
    "url":"={{ 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent("+d+".calendar.calendarId) + '/events/' + "+d+".calendar.googleEventId }}",
    "authentication":"predefinedCredentialType","nodeCredentialType":"googleCalendarOAuth2Api",
    "options":{"timeout":15000,"redirect":{"redirect":{"followRedirects":False}},
               "response":{"response":{"fullResponse":True,"responseFormat":"json","neverError":True}}}}),
 code("Route calendar","const d = "+d+";\nreturn [{json:{action:cp.route(d,$input.first().json,$env.CITAS_GCAL_MIRROR_ENABLED)}}];"),
 iff("Create event","={{ $json.action === 'create' }}"),
 iff("Update event","={{ $json.action === 'update' }}"),
 iff("Delete event","={{ $json.action === 'delete' }}"),
 iff("Already absent","={{ $json.action === 'absent' }}"),
 native("Google Calendar create","create"),native("Google Calendar update","update"),native("Google Calendar delete","delete"),
 code("Calendar event result","return [{json:cp.result("+d+",$input.first().json,'event',$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}];"),
 code("Calendar delete result","return [{json:cp.result("+d+",$input.first().json,'delete',$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}];"),
 code("Calendar absent result","return [{json:cp.result("+d+",null,'absent',$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}];"),
 code("Calendar unknown result","return [{json:cp.result("+d+",null,'unknown',$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}];"),
 http("Calendar result callback",True),
 dict(id="Respond",name="Respond",type="n8n-nodes-base.respondToWebhook",typeVersion=1.4,
      parameters={"respondWith":"json","responseBody":'{"received":true}',"options":{"responseCode":200}})
]
edges=[
 ("Calendar webhook","Prepare calendar"),("Prepare calendar","Authorize calendar"),("Authorize calendar","Calendar permitted"),
 ("Calendar permitted","Lookup Google event",0),("Calendar permitted","Respond",1),
 ("Lookup Google event","Route calendar"),("Route calendar","Create event"),
 ("Create event","Google Calendar create",0),("Create event","Update event",1),
 ("Update event","Google Calendar update",0),("Update event","Delete event",1),
 ("Delete event","Google Calendar delete",0),("Delete event","Already absent",1),
 ("Already absent","Calendar absent result",0),("Already absent","Calendar unknown result",1),
 ("Google Calendar create","Calendar event result"),("Google Calendar update","Calendar event result"),
 ("Google Calendar delete","Calendar delete result"),
 ("Calendar event result","Calendar result callback"),("Calendar delete result","Calendar result callback"),
 ("Calendar absent result","Calendar result callback"),("Calendar unknown result","Calendar result callback"),
 ("Calendar result callback","Respond")
]
connections={}
for edge in edges:
    a,b,*rest=edge
    index=rest[0] if rest else 0
    outputs=connections.setdefault(a,{"main":[]})["main"]
    while len(outputs)<=index: outputs.append([])
    outputs[index].append({"node":b,"type":"main","index":0})
for i,n in enumerate(nodes):
    n["position"]=[(i%5)*300,(i//5)*240]
    if n["type"]=="n8n-nodes-base.if":
        while len(connections[n["name"]]["main"])<2: connections[n["name"]]["main"].append([])
workflow={"id":"citas-phase6-gcal","name":"Citas | Google Calendar espejo (Fase6)","active":False,
    "nodes":nodes,"connections":connections,"settings":{"executionOrder":"v1","timezone":"UTC",
    "errorWorkflow":"citas-phase3-alerts","saveDataSuccessExecution":"none","saveDataErrorExecution":"none",
    "saveManualExecutions":False,"executionTimeout":120},"pinData":{},"tags":[]}
(root/"citas-gcal.json").write_text(json.dumps(workflow,ensure_ascii=False,indent=2)+"\n")
