# 狀態

本檔為已開發功能之最新狀態(現況),對照`sgud/rule/rulebook.md`(藍圖)即知尚未做到者.只記現況,不寫過程(過程寫入`sgud/exp/experience.md`).

## 版本

- `package.json`之`version`由使用者之連動發布流程處理.依賴只有`wsemi`(^1.9.129);不依賴axios,不宣告亦不直接`import` dayjs.
- 最近一次驗證:2026-12-28(yh1732),Node v26.15.1,wsemi 1.9.129,全部9個測試檔(unit、api)118案全過(工作樹連跑5次,另一工作目錄之副本一次;`api-syncData`、`api-requestChart`各單獨連跑20次);eslint(`src`、`test`)0錯誤.`dist`與`docs`由發布流程產製,該輪未重建.

### yh1732(2026-12-28)外審發現之修正

- 兩件外審10條全部重現成立並修正(A4與B4為同一處):改程式7處,改README 2條(選項之〈適用〉與整數範圍).
- 行為改變見README〈Breaking changes〉「晚於1.0.25之版本」.
- 同類套件之同形站點4組未改,見`sgud/feedback/feedback.md` #11~#14.

## 功能與帳本對照

| 功能 | 帳本 | 狀態 | 測試檔 |
|---|---|---|---|
| 工廠`createDwdata(market)`與市場描述之契約(含他realm之Error原樣拋、回傳Promise之拒絕標記為已處理) | W21 | 已做 | `unit-yahooSymbol`、`api-entrances` |
| 預設匯出`WDwdataYahoo()`(通用之Yahoo代號規則) | W22 | 已做 | `unit-yahooSymbol`、`api-entrances` |
| opt本身之判定(V4丙)與每入口一次之快照(wsemi `getOptReader`之`keys`;`debug`、`funLog`最後讀) | W9、W15 | 已做 | `unit-opts`、`api-entrances`、`api-downloadData`、`api-saveData`、`api-syncData` |
| fetch之請求、分類、重試、Retry-After、轉址同源 | W7、W8、W14、W16 | 已做 | `api-requestChart`、`api-downloadData` |
| 全域節制(globalThis之版本化鍵) | W10、W18 | 已做(單一行程內之兩份模組以`?copy`之動態匯入驗;兩個bundle之共用以`npm pack`之產物另驗,見下) | `api-requestChart` K20、K21 |
| 解析、清理、還原、事件(缺`date`者之鍵只收十進位整數字串)、尚未收盤之當日列 | W1~W5 | 已做 | `unit-parseChart`、`api-downloadData` |
| downloadData之回傳與錯誤語意 | W11 | 已做 | `api-downloadData` |
| saveData(整檔原子覆寫、fdData嚴格、name與fdData拒純空白、檔名對應、絕對路徑) | W12、W20 | 已做 | `api-saveData`、`unit-checkPaths` |
| 日期處理用wsemi之日期函數 | W23 | 已做(迄日、`dayStart`、期間之檢測、`Retry-After`日期之驗證);`parseRetryAfter`整件改用共用之件待裁示 | `api-saveData` S15、S16;`api-requestChart` K22;`unit-parseChart` |
| syncData(建立時快照、回調內stop、`syncDone`回調內run即執行新一輪、不重入) | W13 | 已做 | `api-syncData` |
| 診斷輸出之遮罩 | W19 | 已做 | `api-downloadData` D15、`api-syncData` Y5 |
| 不自寫wsemi已有之讀取與判定(`getOptReader`、`isPlainObj`、`chkPath`) | W17 | 已做(第789項刪除自寫版) | `unit-opts`、`unit-checkPaths` |
| 連網手動工具`test/tools/liveChart.mjs` | W14、W16 | 已寫,**未跑**(主控另定時機) | — |
| 建置(`toolg/`、dist) | — | `toolg/` 5支已建(`fns`為`WDwdataYahoo.mjs`、`hookNameDist`為`w-dwdata-yahoo`);dist由發布流程產製 | — |

## 變異驗證之存活者(皆附等價之證據)

- (自寫之整數轉換已刪除,改用wsemi之`rd.int`;其等價證據不再適用.)
- `isThrownErr`之`catch`內`return false`拿掉:回傳值只用於`normalizeCode`之一處`if`,`undefined`與`false`同走改拋固定訊息之分支(改為`true`者由`unit-yahooSymbol` Y10判殺).
- `fileNameOf`之加前綴後再驗拿掉:通用代號規則之字元集內不可達(`unit-checkPaths` C5窮舉長度1~4之全部代號,加前綴者皆合規則).

## 已知缺口與待辦

- 三個`UND_ERR_*`逾時碼未以實際連線觸發(只有`classifyResult`之純函數案);HTTPS經代理未驗證.
- `liveChart.mjs`未跑:fetch另送之標頭(`accept-language`、`sec-fetch-mode`)是否使來源回403/429尚未觀察.
- 市場套件(台股、美股)之薄包裝為另輪(依賴本套件發布後);本套件之修正須待市場套件重建發布才到達其dist之使用者(W18).
- 市場套件(台股、美股)之測試仍字面比對本套件之舊訊息者,須於其下次任務時配合(見第789項報告〈下游影響〉;本套件不改他套件).
- `saveData`之目標為符號連結時回`saveError`(wsemi 1.9.91之行為),未於本套件以測試實測(Windows建符號連結須權限).
- `parseRetryAfter`與`w-dwdata-source`之`parseRetryAfter`重複,日期判定已一致而收受之格式仍不同(帳本W23);合併之落點(移入wsemi,或調整層級後直接依賴底層)待裁示.
