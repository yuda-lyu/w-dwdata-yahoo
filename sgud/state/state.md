# 狀態

本檔為已開發功能之最新狀態(現況),對照`sgud/rule/rulebook.md`(藍圖)即知尚未做到者.只記現況,不寫過程(過程寫入`sgud/exp/experience.md`).

## 版本

- `package.json`之`version`由使用者之連動發布流程處理.依賴只有`wsemi`(^1.9.137)與`w-dwdata-source`(^1.0.28);不依賴axios,不宣告亦不直接`import` dayjs.
- 最近一次驗證:2027-01-02(yd0850),Node v26.15.1,wsemi 1.9.137,w-dwdata-source 1.0.28,全部9個測試檔(unit、api)139案全過;eslint(`src`、`test`)0錯誤.`dist`與`docs`由發布流程產製,該輪未重建.

### yd0850(2027-01-02)改用家族共用底層

- 請求層改用`createRequester`、定時同步改用`createSync`、選項檢測改用`toEndpoint`、`checkTimes`、`checkName`、`readFdWrite`、`showCode`(W25);自寫之同功能函數與`src/timers.mjs`已刪除.
- 停抓跨呼叫生效、503依`Retry-After`等待、不向他源送出、本體上限64 MiB(W7、W10、W16、W18);`run()`後隨即`stop()`不送請求、`stop()`後`run()`於舊輪結束即跑(W13);`fdData`含不成對之代理碼元改拒(W12).
- 行為改變見README〈Breaking changes〉「晚於1.0.29之版本」.打包時底層內嵌於產物(W25).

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
| 請求(底層之`createRequester`)、分類、重試、Retry-After、停抓、轉址同源 | W7、W8、W14、W16、W25 | 已做 | `api-requestChart`、`api-downloadData` |
| 節制與停抓(以主機為單位;狀態由底層存於globalThis,範圍為同一執行緒) | W10、W18 | 已做(同一執行緒內之兩份模組以`?copy`之動態匯入驗) | `api-requestChart` K11、K20、K21、K26、`api-downloadData` D17 |
| 解析(日期依`exchangeTimezoneName`逐筆換算,缺或無效才依`gmtoffset`)、清理、還原(還原收盤長度不符視為沒有)、事件(缺`date`者之鍵只收十進位整數字串)、尚未收盤之當日列 | W1~W5 | 已做 | `unit-parseChart`、`api-downloadData` |
| downloadData之回傳與錯誤語意 | W11 | 已做 | `api-downloadData` |
| saveData(整檔原子覆寫、fdData嚴格、name與fdData拒純空白與Windows不能使用之名稱、fdData拒不成對之代理碼元、檔名對應、絕對路徑) | W12、W20 | 已做 | `api-saveData`、`unit-checkPaths` |
| 日期處理用wsemi之日期函數 | W23 | 已做 | `api-saveData` S15、S16;`unit-parseChart` |
| syncData(底層之`createSync`;建立時快照、不重入、停止與重新開始) | W13、W25 | 已做 | `api-syncData` |
| 診斷輸出之遮罩、過程訊息依`useShowLog`、失敗訊息帶代碼 | W19 | 已做 | `api-downloadData` D13、D15、`api-saveData` S9、`api-syncData` Y5 |
| 不自寫wsemi已有之讀取與判定(`getOptReader`、`isPlainObj`、`chkPath`) | W17 | 已做(第789項刪除自寫版) | `unit-opts`、`unit-checkPaths` |
| 執行參數先落在底層之範圍(極值與無效值皆不拋) | W9、W25 | 已做 | `api-entrances` E12、`api-requestChart` K30 |
| 連網手動工具`test/tools/liveChart.mjs` | W14、W16 | 2026-12-29 實跑全數通過(改用底層之前;之後未連網實跑);同日另以實際回應逐日核對 `EURUSD=X`、`GC=F`、`BTC-USD`、`AAPL`、`2330.TW`、`0700.HK`、`^NZ50` 之日期與收盤價,皆相同 | — |
| 建置(`toolg/`、dist) | — | `toolg/` 5支已建(`fns`為`WDwdataYahoo.mjs`、`hookNameDist`為`w-dwdata-yahoo`);dist由發布流程產製 | — |

## 變異驗證之存活者(皆附等價之證據)

- (自寫之整數轉換已刪除,改用wsemi之`rd.int`;其等價證據不再適用.)
- `dayOfZone`內`date2dayTZ(0, tzName)`之0改為1或-1:該呼叫只比對結果是否為空字串,而0、1、-1毫秒皆為有效時刻且年份在範圍內,空字串與否只取決於時區名(以「三值之判定不同即拋錯」之哨兵跑全套,無案轉紅).
- `fileNameOf`之加前綴後再驗拿掉:通用代號規則之字元集內不可達(`unit-checkPaths` C5窮舉長度1~4之全部代號,加前綴者皆合規則).

## 已知缺口與待辦

- 三個`UND_ERR_*`逾時碼未以實際連線觸發(只以拋出同形錯誤之替身驗);HTTPS經代理未驗證.
- 外匯、期貨之日期只以合成資料驗證(期望值另以`Intl.DateTimeFormat`算出),未以獨立來源之日線逐日對拍.
- `stop()`不中斷進行中之輪:其請求、重試與存檔照常完成(W13).
- 規則帳本約34KB,已逾整理門檻,尚未依類型拆檔.
- fetch另送之標頭(`accept-language`、`sec-fetch-mode`):2026-12-29以`liveChart.mjs`實跑約5個請求未被擋(無403、429);大量請求時未觀察.
- 市場套件(台股、美股)之薄包裝為另輪(依賴本套件發布後);本套件之修正須待市場套件重建發布才到達其dist之使用者(W18).
- 市場套件(台股、美股)之測試仍字面比對本套件之舊訊息者,須於其下次任務時配合(見第789項報告〈下游影響〉;本套件不改他套件).
- `saveData`之目標為符號連結時回`saveError`(wsemi 1.9.91之行為),未於本套件以測試實測(Windows建符號連結須權限).
- 停抓之狀態只在同一行程內;行程重啟後不保留.
