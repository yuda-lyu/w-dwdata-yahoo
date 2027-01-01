# 狀態

本檔為已開發功能之最新狀態(現況),對照`sgud/rule/rulebook.md`(藍圖)即知尚未做到者.只記現況,不寫過程(過程寫入`sgud/exp/experience.md`).

## 版本

- `package.json`之`version`由使用者之連動發布流程處理.依賴只有`wsemi`(^1.9.135);不依賴axios,不宣告亦不直接`import` dayjs.
- 最近一次驗證:2027-01-01(ds1788:不同源之回應取消本體不等待,W16、K25),Node v26.15.1,wsemi 1.9.135,全部9個測試檔(unit、api)135案全過;eslint(`src`、`test`)0錯誤;行為改變見README〈Breaking changes〉「晚於1.0.28之版本」.`dist`與`docs`由發布流程產製,該輪未重建.

### yh1849(2026-12-29)外審與每日盤查之修正

- 改程式9條:日期依時區名逐筆換算(W1、W4)、還原收盤長度不符視為沒有(W2)、`fdData`帶`winName`(W12)、所拋之值以`isErr`判定(W21)、市場選項濾除保留鍵(W9)、`invalid response`依`useShowLog`與寫檔失敗印代碼(W19)、`onTrace`無效時警告(W9)、`rejectOpt`改用`rd.assertOpt()`(W17).
- 只改文件2條:`timeRetry`為0時`Retry-After`照樣等待、節制只在同一執行緒內共用(W7、W10).
- 行為改變見README〈Breaking changes〉「晚於1.0.26之版本」.

## 功能與帳本對照

| 功能 | 帳本 | 狀態 | 測試檔 |
|---|---|---|---|
| 工廠`createDwdata(market)`與市場描述之契約(所拋之值以wsemi`isErr`判定、回傳Promise之拒絕標記為已處理、`optKeys`濾除`debug`與`funLog`) | W21、W9 | 已做 | `unit-yahooSymbol`、`api-entrances` |
| 預設匯出`WDwdataYahoo()`(通用之Yahoo代號規則) | W22 | 已做 | `unit-yahooSymbol`、`api-entrances` |
| opt本身之判定(V4丙)與每入口一次之快照(wsemi `getOptReader`之`keys`;`debug`、`funLog`最後讀) | W9、W15 | 已做 | `unit-opts`、`api-entrances`、`api-downloadData`、`api-saveData`、`api-syncData` |
| fetch之請求、分類、重試、Retry-After、轉址同源 | W7、W8、W14、W16 | 已做 | `api-requestChart`、`api-downloadData` |
| 全域節制(globalThis之版本化鍵;範圍為同一執行緒) | W10、W18 | 已做(同一執行緒內之兩份模組以`?copy`之動態匯入驗;兩個bundle之共用以`npm pack`之產物另驗,見下) | `api-requestChart` K20、K21 |
| 解析(日期依`exchangeTimezoneName`逐筆換算,缺或無效才依`gmtoffset`)、清理、還原(還原收盤長度不符視為沒有)、事件(缺`date`者之鍵只收十進位整數字串)、尚未收盤之當日列 | W1~W5 | 已做 | `unit-parseChart`、`api-downloadData` |
| downloadData之回傳與錯誤語意 | W11 | 已做 | `api-downloadData` |
| saveData(整檔原子覆寫、fdData嚴格、name與fdData拒純空白與Windows不能使用之名稱、檔名對應、絕對路徑) | W12、W20 | 已做 | `api-saveData`、`unit-checkPaths` |
| 日期處理用wsemi之日期函數 | W23 | 已做(迄日、`dayStart`、期間之檢測、`Retry-After`日期之驗證);`parseRetryAfter`改用家族共用底層尚未做 | `api-saveData` S15、S16;`api-requestChart` K22;`unit-parseChart` |
| syncData(建立時快照、回調內stop、`syncDone`回調內run即執行新一輪、不重入) | W13 | 已做 | `api-syncData` |
| 診斷輸出之遮罩、過程訊息依`useShowLog`、失敗訊息帶代碼 | W19 | 已做 | `api-downloadData` D13、D15、`api-saveData` S9、`api-syncData` Y5 |
| 不自寫wsemi已有之讀取與判定(`getOptReader`、`isPlainObj`、`chkPath`) | W17 | 已做(第789項刪除自寫版) | `unit-opts`、`unit-checkPaths` |
| 連網手動工具`test/tools/liveChart.mjs` | W14、W16 | 2026-12-29 實跑全數通過;同日另以實際回應逐日核對 `EURUSD=X`、`GC=F`、`BTC-USD`、`AAPL`、`2330.TW`、`0700.HK`、`^NZ50` 之日期與收盤價,皆相同 | — |
| 建置(`toolg/`、dist) | — | `toolg/` 5支已建(`fns`為`WDwdataYahoo.mjs`、`hookNameDist`為`w-dwdata-yahoo`);dist由發布流程產製 | — |

## 變異驗證之存活者(皆附等價之證據)

- (自寫之整數轉換已刪除,改用wsemi之`rd.int`;其等價證據不再適用.)
- `dayOfZone`內`date2dayTZ(0, tzName)`之0改為1或-1:該呼叫只比對結果是否為空字串,而0、1、-1毫秒皆為有效時刻且年份在範圍內,空字串與否只取決於時區名(以「三值之判定不同即拋錯」之哨兵跑全套,無案轉紅).
- `fileNameOf`之加前綴後再驗拿掉:通用代號規則之字元集內不可達(`unit-checkPaths` C5窮舉長度1~4之全部代號,加前綴者皆合規則).

## 已知缺口與待辦

- 三個`UND_ERR_*`逾時碼未以實際連線觸發(只有`classifyResult`之純函數案);HTTPS經代理未驗證.
- 外匯、期貨之日期只以合成資料驗證(期望值另以`Intl.DateTimeFormat`算出),未以獨立來源之日線逐日對拍.
- 執行中停止再啟動時第二輪不開始(W13載為現行行為),是否改變另案決定.
- 規則帳本約34KB,已逾整理門檻,尚未依類型拆檔.
- fetch另送之標頭(`accept-language`、`sec-fetch-mode`):2026-12-29以`liveChart.mjs`實跑約5個請求未被擋(無403、429);大量請求時未觀察.
- 市場套件(台股、美股)之薄包裝為另輪(依賴本套件發布後);本套件之修正須待市場套件重建發布才到達其dist之使用者(W18).
- 市場套件(台股、美股)之測試仍字面比對本套件之舊訊息者,須於其下次任務時配合(見第789項報告〈下游影響〉;本套件不改他套件).
- `saveData`之目標為符號連結時回`saveError`(wsemi 1.9.91之行為),未於本套件以測試實測(Windows建符號連結須權限).
- `parseRetryAfter`與`w-dwdata-source`之`parseRetryAfter`重複,日期判定已一致而收受之格式仍不同(帳本W23);合併併入「改用家族共用底層」一項,尚未做.
