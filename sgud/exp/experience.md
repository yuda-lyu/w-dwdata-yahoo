# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.過長時抽出舊者為`experience_<年月日>.md`,並於本檔註明何時抽出.

## 2026-11-30 首版實作(第766項實作輪1)

- **Node內建fetch與axios之差異**(本機假伺服器實測,Node 24.22.1):多個同名`Retry-After`被接合為`'2, 3'`(axios取第一個);300附Location不跟隨(axios跟隨);轉址上限20次(axios 21);網路錯誤為`TypeError('fetch failed')`,系統錯誤碼在`err.cause.code`(如`ECONNREFUSED`、`UND_ERR_SOCKET`、壞gzip之`Z_DATA_ERROR`);中止為`AbortError`(無code,以`signal.aborted`判);`res.text()`去UTF-8之BOM;fetch另送`accept-language: *`、`sec-fetch-mode: cors`.
- **假伺服器之本體失敗案**:送標頭與部分本體(`Content-Length`大於實際)後切斷得`UND_ERR_SOCKET`,懸置則由套件之計時中止(`AbortError`);兩者皆於`res.text()`拋出,狀態與標頭已可讀.
- **跨來源之假伺服器**:同為127.0.0.1而埠不同即不同源,另起一個假伺服器即可測轉址至他源(不必用[::1]).
- **兩份模組之共用狀態**:以`import('../src/requestChart.mjs?copy=x')`得同一檔之另一份模組實例(其相對匯入之`timers.mjs`仍為同一份),可在單元測試內驗「模組層狀態不共用、globalThis之狀態共用」.
- **mocha之--exit**:變異使`syncData`之斷言失敗而未呼叫`stop()`時,計時器使行程不結束;變異腳本加`--exit`(只影響結束,不影響判定).
- **變異之等價判讀**:兩道互為備援之檢查(停止旗標與「先裝計時器再執行首輪」)中,旗標於新次序下不可達,依「成對移除即紅、單獨移除存活」判為死碼而刪除;`cint`之-0正規化同理(`cint`不回-0)而刪除.
- **Write/Edit之跳脫**:參數內容之`é`、`　`等非控制字元被解碼為字元本身(字串字面值之語意不變),`\u0000`、`\u001b`等控制字元保留為跳脫;正規式之字元範圍寫控制字元(本庫`RE_ENDPOINT_BAD`)者寫入後以`od -c`回驗.
- **Edit剪尾端空白**:`new_string`以`=`加空白結尾時空白被剪(`let X ='...'`),eslint之`space-infix-ops`攔下;錨點與新字串皆以非空白字元結尾.

## 2026-12-01 改用wsemi 1.9.91之新函數(第789項)

- **opt本身之拒絕與次序**:wsemi之`rd.strict`遇非一般物件之opt才拒(V4丙),若只靠它,拒絕發生於第一個嚴格鍵被讀時(晚於name、symbol、timeStart之檢測).有嚴格鍵之入口要「opt先於一般參數」,於建立讀取函數後立即依`rd.opt`判定,並以`rd.strict`拋出(訊息仍由wsemi產生,本套件不另存訊息常數).
- **夾具市場會遮住次序之變異**:測試用之市場描述於`normalizeSymbol`一開頭即`view.strict`,使「拿掉入口之opt檢查」之變異照樣得同一訊息而存活之虞;次序之斷言須另用不讀嚴格鍵之市場(`WDwdataYahoo()`)並配無效之name或timeStart.
- **嚴格之路徑鍵要分層訊息**:`rd.strict`只有一個種類描述,`chkPath`有兩層(非空字串/NUL);以`rd.strict`判種類(字串;描述取`a non-empty string`,同`chkPath`之第一層)再以`chkPath`判內容,兩者之訊息一致.
- **等待事件之測試使變異懸置**:拿掉`onTrace`之變異,等待事件之測試全數逾時,整批跑超過行程逾時而無摘要(判未判定);改以單檔、短逾時(3秒)重跑即得殺死.
- **Proxy之opt**:wsemi 1.9.91之`getOptReader`只經`getOwnPropertyDescriptor`取值,`get`陷阱拋錯者照取目標之值(舊之自寫快照判為讀取拋錯);測試之「讀取拋錯」改以`getOwnPropertyDescriptor`陷阱或存取器建立.
