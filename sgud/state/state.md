# 狀態

本檔為已開發功能之最新狀態(現況),對照`sgud/rule/rulebook.md`(藍圖)即知尚未做到者.只記現況,不寫過程(過程寫入`sgud/exp/experience.md`).

## 版本

- `package.json`之`version`為1.0.0(未發布;發布與版號由使用者之連動發布流程處理).依賴只有`wsemi`(^1.9.90);不依賴axios.
- 最近一次驗證:2026-11-30,Node v24.22.1,`npm test` 106案全過;eslint(`src`、`test`、`g-saveData.mjs`)0錯誤;變異驗證119項(殺116、存活3:基準與2項等價,見下).

## 功能與帳本對照

| 功能 | 帳本 | 狀態 | 測試檔 |
|---|---|---|---|
| 工廠`createDwdata(market)`與市場描述之契約 | W21 | 已做 | `unit-yahooSymbol`、`api-entrances` |
| 預設匯出`WDwdataYahoo()`(通用之Yahoo代號規則) | W22 | 已做 | `unit-yahooSymbol`、`api-entrances` |
| opt本身之判定與每入口一次之快照 | W9、W15 | 已做 | `unit-opts`、`api-entrances`、`api-downloadData`、`api-saveData`、`api-syncData` |
| fetch之請求、分類、重試、Retry-After、轉址同源 | W7、W8、W14、W16 | 已做 | `api-requestChart`、`api-downloadData` |
| 全域節制(globalThis之版本化鍵) | W10、W18 | 已做(單一行程內之兩份模組以`?copy`之動態匯入驗;兩個bundle之共用以`npm pack`之產物另驗,見下) | `api-requestChart` K20、K21 |
| 解析、清理、還原、事件、尚未收盤之當日列 | W1~W5 | 已做 | `unit-parseChart`、`api-downloadData` |
| downloadData之回傳與錯誤語意 | W11 | 已做 | `api-downloadData` |
| saveData(整檔原子覆寫、fdData嚴格、檔名對應、絕對路徑) | W12、W20 | 已做 | `api-saveData`、`unit-checkPaths` |
| syncData(建立時快照、回調內stop、不重入) | W13 | 已做 | `api-syncData` |
| 診斷輸出之遮罩 | W19 | 已做 | `api-downloadData` D15、`api-syncData` Y5 |
| 自寫之最小實作(嚴格讀取、路徑判定) | W17 | 已做;待wsemi提供後改用(主控第770項) | `unit-opts`、`unit-checkPaths` |
| 連網手動工具`test/tools/liveChart.mjs` | W14、W16 | 已寫,**未跑**(主控另定時機) | — |
| 建置(`toolg/`、dist) | — | `toolg/` 5支已建(`fns`為`WDwdataYahoo.mjs`、`hookNameDist`為`w-dwdata-yahoo`);dist由發布流程產製 | — |

## 變異驗證之存活者(皆附等價之證據)

- 整數之轉換改回原型之`Number(v.trim())`:對iseint通過之150,685個隨機輸入,與`cint`之結果逐一相同(差異0;`cint`不回-0).
- `fileNameOf`之加前綴後再驗拿掉:通用代號規則之字元集內不可達(`unit-checkPaths` C5窮舉長度1~4之全部代號,加前綴者皆合規則).

## 已知缺口與待辦

- 三個`UND_ERR_*`逾時碼未以實際連線觸發(只有`classifyResult`之純函數案);HTTPS經代理未驗證.
- `liveChart.mjs`未跑:fetch另送之標頭(`accept-language`、`sec-fetch-mode`)是否使來源回403/429尚未觀察.
- 市場套件(台股、美股)之薄包裝為另輪(依賴本套件發布後);本套件之修正須待市場套件重建發布才到達其dist之使用者(W18).
- wsemi之`getOptReader`嚴格讀取與路徑段判定提供後,刪除W17所列之自寫實作.
