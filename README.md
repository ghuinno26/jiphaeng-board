# 혁신지원사업 집행 현황판 (웹)

팀이 함께 쓰는 집행 현황판입니다. 팀 암호로 들어갑니다.

- 결재 문서의 캡처·PDF를 올리면 Claude가 읽어 등록합니다. 읽기는 중계 서버(`relay/worker.js`, Cloudflare Worker)를 거치며, Claude API 키는 중계 서버의 비밀값에만 있습니다.
- 이 웹 현황판이 기준 자료입니다. 등록·수정·삭제와 프로그램의 예산·부서·항목 고치기를 모두 여기서 합니다. 메뉴의 「자료 백업 받기」로 문서·프로그램 목록·계획서 내용·메모를 파일로 받아 두고, 되돌릴 일이 생기면 「백업 파일과 견주기」로 올려 고른 것만 되살립니다. 같은 파일을 Claude 현황판의 「웹 자료 맞춰 보기」에 올리면 그쪽을 여기에 맞출 수 있습니다.
- 고칠 곳에는 띠지 메모를 붙이고 「메모」에서 모아 봅니다. 메모는 이 저장 공간에만 있고 전송 파일에는 들어가지 않습니다.
- 「점검」에서 「확인함」을 누른 것은 `memos`에 `{ kind: 'ack', keys: […] }`로 저장합니다. 메모처럼 전송 파일에는 들어가지 않습니다.
- 색·글꼴·펜은 「꾸미기」에서 기기마다 고릅니다. 고르지 않으면 업무노트에서 고른 것을 따릅니다.
- 문서는 기기에 저장해 두고, 다시 열 때는 마지막으로 받은 뒤 바뀐 문서만 받습니다. `docs`와 `deleted`의 문서에는 저장할 때마다 `syncAt`에 서버 시각(`serverTimestamp()`)을 넣습니다. **다른 프로그램이 저장 공간에 직접 쓸 때도 반드시 넣어야 합니다.** 빠뜨리면 다른 기기에서 늦게 보입니다. 문서를 지울 때는 `deleted/<문서 id>`에 `at`과 `syncAt`을 남깁니다.
- 인터넷이 끊긴 채 저장한 것은 기기에 적어 두었다가, 다시 연결되거나 그 기기에서 다시 열 때 보냅니다. 그 사이 다른 사람이 같은 문서를 고쳤으면 덮어쓰지 않고 어느 쪽을 둘지 묻습니다. 기기에 둔 자료와 보내지 못한 저장은 「이 기기에서 나가기」로 지웁니다.
- 탭은 Alt+1~7로 옮기고, / 키를 누르면 검색칸으로 갑니다.
- 메뉴의 「이 화면 인쇄」는 위쪽 띠와 단추를 빼고 A4 가로로 찍습니다. 화면에 펼쳐 둔 내용만 찍힙니다.
- 세부 프로그램 화면의 「자율혁신계획에 적힌 내용」은 저장 공간의 `meta/plan`에 있습니다. 백업 파일이나 전송 파일을 올려 바꿉니다.
- 이 저장소에는 화면 코드만 있습니다. 프로그램 목록, 계획서 내용, 등록 문서는 팀 암호로 여는 저장 공간에만 들어가며, 원본 그림은 저장하지 않습니다.
- 팀 암호를 아는 사람은 누구나 현황판을 보고 문서를 등록·수정·삭제할 수 있습니다.

`index.html`은 Claude 현황판의 화면 코드에서 만들어지므로 직접 고치지 않습니다.

## 저장 공간에 직접 쓰는 프로그램 (그룹웨어 자동 등록 등)

`docs`에 문서를 새로 넣거나 고칠 때마다 `syncAt`에 서버 시각을 넣습니다. PC 시각을 글자로 넣으면 안 됩니다. 한 건이라도 빠지면 그 문서가 늦게 보이고, 기기마다 전체 문서를 다시 읽습니다.

```js
// 웹 SDK
await setDoc(doc(db, "rooms", room, "docs", id), { ...문서, syncAt: serverTimestamp() });
```

```python
# Python (firebase-admin, google-cloud-firestore)
from google.cloud import firestore
db.document(f"rooms/{room}/docs/{id}").set({**문서, "syncAt": firestore.SERVER_TIMESTAMP})
```

```json
// REST (documents:commit)
{ "writes": [{ "update": { "name": "…/documents/rooms/<room>/docs/<id>", "fields": { } },
  "updateTransforms": [{ "fieldPath": "syncAt", "setToServerValue": "REQUEST_TIME" }] }] }
```

### 묶음 문서: 한 문서에 세부 프로그램이 여럿일 때

문서는 한 건으로 저장하고 `shares`에 프로그램마다의 몫을 적습니다. 모든 종류(`report`, `notice`, `request`, `expense`, `result`)에 쓸 수 있습니다.

```json
{ "type": "report", "amount": 6000000, "programCode": "N-1-1-1-1",
  "items": [{ "name": "외부용역비", "amount": 6000000, "method": "세금계산서", "due": "2026.12." }],
  "shares": [
    { "programCode": "N-1-1-1-1", "amount": 5000000, "items": [{ "name": "외부용역비", "amount": 5000000 }] },
    { "programCode": "N-1-1-1-2", "amount": 1000000, "items": [{ "name": "외부용역비", "amount": 1000000 }] }
  ] }
```

- `amount`와 `items`는 문서에 적힌 전체 금액이고, `shares`의 `amount`를 더한 값과 같아야 합니다. 다르면 「점검」에 나옵니다.
- `programCode`에는 첫 몫의 코드를 적습니다. 서로 다른 프로그램이 둘 이상일 때만 묶음으로 봅니다.
- 몫의 `items`에 없는 지출방법·지출예정일은 문서의 같은 항목 것을 씁니다.
- 지출결의서의 `linkId`는 몫이 아니라 청구 문서의 id를 적습니다.
- 수정 계획(`revised: true`)인데 어떤 프로그램에서는 앞선 계획을 대신하지 않고 더하는 금액이면, 그 몫에만 `"revised": false`를 적습니다. 적지 않으면 문서의 것을 따릅니다.

문서를 지울 때는 `docs/<id>`를 지우고 `deleted/<id>`에 `{ at: ISO 시각, syncAt: 서버 시각 }`을 남깁니다.

## 중계 서버 설정 (Cloudflare Worker)

1. Cloudflare 대시보드 → Workers & Pages → Create → Worker 만들기(이름 예: `jiphaeng-reader`) → Deploy
2. Edit code에서 `relay/worker.js` 내용을 붙여 넣고 Deploy
3. Settings → Variables and Secrets에 비밀값(Secret) 두 개 추가
   - `ANTHROPIC_API_KEY`: Claude Console에서 만든 API 키
   - `TEAM_PASS`: 웹 현황판의 팀 암호
4. 웹 현황판의 「읽기 설정」에 Worker 주소(`https://….workers.dev`)를 넣고 연결 시험 → 저장
