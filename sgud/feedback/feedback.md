# 回饋

任務結束時對自有套件、全域技能、全域設定之調整提案,一條一列(只是紀錄與提案,不因此自行修改他套件、全域技能或全域設定).

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2026-11-30 | 自有套件 | wsemi `getOptReader` | 新增嚴格讀取(未給取預設;讀取拋錯與給了而無效皆拒;每鍵只讀一次並可取快照;只讀自有屬性),本套件現以`src/opts.mjs`之`snapOpt`、`rdStrict`自寫最小實作(帳本W17);主控已另立第770項 | `src/opts.mjs`;wsemi 1.9.90之`getOptReader`讀取拋錯視為未給 |
| 2026-11-30 | 自有套件 | wsemi(路徑參數之單一判定) | 與w-dwdata-binance同一組判定(根資料夾:非空字串不含NUL;一段之名稱:另經`isFileName`之Windows嚴格規則),兩套件各自寫;主控已另立第770項 | `src/checkPaths.mjs`;w-dwdata-binance之`src/checkPaths.mjs` |
| 2026-11-30 | 全域技能 | role-coder-for-validate(Step 2第8點) | 「Write/Edit之`\uXXXX`會先被解碼」宜細分:本次實測非控制字元(`é`、`　`)被解碼為字元本身,控制字元(`\u0000`、`\u001b`、`\u0085`)保留為跳脫;字串字面值之語意不變,而正規式之字元範圍若以非控制字元之跳脫表示則會被改寫 | 本庫`test/api-requestChart.test.mjs`(K19之`café`寫入後為`café`)、`test/api-downloadData.test.mjs`(D14之`\u0000`保留、`　`變為字元);以`od -c`回驗 |
| 2026-12-01 | 自有套件 | wsemi `getOptReader` | 有嚴格鍵之入口須於最前拒非一般物件之opt(使opt之判定先於一般參數)時,目前只能依`rd.opt`判定後呼叫一次`rd.strict`以取得wsemi之訊息(`MSG_OPT`未匯出);提案:讀取函數增一個成員(如`rd.requireObject()`,opt為`'invalid'`或`'unreadable'`即拋`invalid opt: must be a readable object`),各套件不必各寫此包裝 | 本套件`src/opts.mjs`之`rejectOpt`;w-dwdata-binance、-deribit同輪遷移亦有嚴格鍵 |
| 2026-12-01 | 自有套件 | wsemi `chkPath`＋`rd.strict` | 寫入目標之路徑為嚴格鍵時,要`chkPath`之分層訊息須兩步(`rd.strict`判字串與讀取拋錯、再`chkPath`判空字串與NUL),且`rd.strict`之種類描述須手抄`chkPath`第一層之字樣才一致;提案:`chkPath`另提供可直接作`rd.strict`檢測之形式,或`rd.strict`之check可回傳訊息字串 | 本套件`src/checkPaths.mjs`之`readFdData`;w-dwdata-binance之`fdData`同形 |
| 2026-11-30 | 全域技能 | role-coder-for-test(§10變異) | 變異之鏡像根可置於本庫`./tmp/`之下而不建目錄連結:裸名匯入自鏡像根向上解析到本庫之`node_modules`(本庫自己之相依,非他專案);mocha加`--exit`免得失敗之案留下計時器使行程懸置至逾時 | `tmp/yh766b/mut/run-mut.mjs`(本輪暫存,已清);第一輪3項因懸置而跑滿120秒 |
| 2026-12-03 | 自有套件 | wsemi(Retry-After標頭之解析) | HTTP之`Retry-After`解析現有至少三份:`w-dwdata-source`之`parseRetryAfter`(三種HTTP-date、以`istime`驗日期)、本套件與`w-dwdata-binance`各自之版本(行為較寬).屬通用處理,提案收入wsemi,各套件改用 | 本套件`src/requestChart.mjs`之`parseRetryAfter`;`w-dwdata-binance`之`src/requestKlines.mjs`;`w-dwdata-source`之`src/retryAfter.mjs` |
| 2026-12-03 | 自有套件 | w-dwdata-source `parseRetryAfter`(合併時一併定義) | rfc850兩位數年以`now`之世紀換算,`1999-12-31T23:59:59Z`收到`01-Jan-00`得0(應為1秒後);50年界只比年份(該套件前輪已記);星期名與日期不符之寫法照收.移入共用套件前宜明定 | 本輪外審實測;`w-dwdata-source`之`src/retryAfter.mjs` |
| 2026-12-03 | 全域設定 | 同類函數歸屬之規格(「改用底層之件」類之任務) | 要求使用端改直接依賴某自有套件前,宜先核對兩者之發布層級:同層之相依會使連動發布之層級閘門失敗,須使用者改資料夾層號(下游亦連動);任務書或規格可要求主控派工時先查 | 本套件(第4層)對`w-dwdata-source`(第4層),且本套件另有第5層之下游 |
