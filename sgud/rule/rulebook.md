# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

本套件為Yahoo圖表端點之日線下載、清理、還原與落檔共用核心;市場專屬之代號規則(原W6)屬各市場套件之帳本,不在本檔.需求出處:使用端 Gitea #256、#257(核心之設計見第766項).

測試之執行:`npm test`;單檔:`npx mocha --no-parallel test/<檔> --timeout 180000`(須以套件根為工作目錄).連網之手動核對:`node test/tools/liveChart.mjs`(不在`npm test`內).

## 軸

- **代號**:通用規則(字母、數字、`&`、1~4段、`.`/`-`/`=`、`^`、長度1~24、大小寫、非ASCII、非字串);市場描述之normalizeSymbol(拋Error、拋非Error、回傳非字串/包裝物件/未大寫/不合通用規則、讀市場專屬之鍵).
- **opt本身**:`undefined`/`null`、一般物件(含無原型、可讀之Proxy)、陣列/函數/類別實例/原始值、已撤銷之Proxy、取原型即拋錯之Proxy.
- **opt之各鍵**:未給、`null`、有效、給了而無效、讀取拋錯(存取器、Proxy陷阱)、繼承鍵;種類:必須參數、嚴格鍵(下載來源、資料口徑、寫入目標)、執行參數.
- **期間**:`timeStart`、`timeEnd`(交易所當地之日期,含兩端)、同一日、起日早於1900年、迄日過遠、迄日在未來.
- **來源之回應**:狀態(2xx/3xx/400/403/404/429/4xx/5xx)×本體(合格JSON/無timestamp/只有事件/HTML/JSON非物件/空/204/gzip/壞gzip/BOM)×標頭(Retry-After之有無、整數、日期、多值、不合)×連線(拒絕、切斷、逾時、標頭已到而本體失敗)×轉址(同源、他源、300、無Location、Location無法解析、超過5次)×本體大小(64 MiB以內、超過).
- **同一主機之前次結果**:無、429或403用盡重試、429之`Retry-After`過長(停抓中;剩餘時間不超過、超過`timeRetryMax`)、429或503附`Retry-After`而等待中、其餘失敗用盡重試.
- **來源列之品質**:欄位缺、非正、非number、最高小於最低、開收超出高低、同日重複、時刻非遞增、當地日期與UTC日期不同(正負偏移)、時間戳為當地午夜或開盤時刻、日光節約之起迄前後、時區名(有效/缺/非字串/`Intl`不接受)、無還原收盤陣列(含空陣列與長度不符)、還原值溢位或下溢、尚未收盤之當日列.
- **輸出**:`downloadData`(陣列/`{ rows, dividends, splits }`/`undefined`)、`saveData`之檔案與回傳、`syncData`之回合.
- **模組之份數**:同一行程之同一執行緒內本套件之一份或多份模組(市場套件之dist各自內嵌本核心).

## 規則

### W1 日期為交易所當地之交易日

- 各列之`time`為`YYYY-MM-DDT00:00:00`,日期 = `timestamp`(epoch秒)逐筆依`meta.exchangeTimezoneName`(IANA時區名)換算(wsemi之`date2dayTZ`;各筆之偏移依其時刻,含日光節約).日線與事件(W4)共用同一個換算函數.
- 時區名缺、非字串或`Intl`不接受者才退回以`meta.gmtoffset`換算(`timestamp`加其秒數後取UTC日期):`gmtoffset`須為有限之number(`Number.isFinite`,不轉換型別;不用`Number()`,其遇物件會執行`valueOf`/`toString`而可能拋錯)且在±64800秒(±18小時,ISO 8601之偏移上限)內,否則以0計.檔頭與`meta`仍照錄來源之`gmtoffset`.
- 不得以單一之`gmtoffset`換算全部:其為請求當下之偏移,以當地午夜為時間戳之標的(外匯、期貨等)於非日光節約期間查詢時,日光節約期間之日期少一天而出現週末日期;以開盤時刻為時間戳者(股票類)不受影響,故只看股票之對拍驗不出.
- 不減少`Intl`之呼叫(不以「偏移只在換日光節約時改變」為據快取):2萬列約0.16秒,相對於一次下載可忽略.
- 驗證範圍:台股與美股權益類曾以獨立資料逐日對拍(以`gmtoffset`換算時所做;開盤時刻之日期兩法相同);外匯、期貨等以合成資料驗證,未以獨立資料逐日對拍(README記明).
- 請求之期間為`[起日前1天, 迄日後2天]`之UTC午夜(`period1`不早於-2208988800、`period2`不晚於9999999999),回應後依當地日期篩選.
- 單一擁有者:`src/parseChart.mjs`之`dayOfZone`(換算之唯一入口;退回路徑為`toLocalDay`)、`parseChart`之meta;`src/downloadData.mjs`之`downloadDataDetail`之period.
- 盤點指令:`git grep -nE "gmtoffset|toLocalDay|dayOf" -- src`;以`off`換算日期者只有`dayOfZone`內之退回路徑一處,日線與事件兩站點皆用`dayOf`.
- 測試:`unit-parseChart` P7(正負偏移、有無時區名各跑)、P8(退回路徑之`gmtoffset`)、P10、P16、P19、P21(五個時區、兩種查詢季節、午夜與開盤,不得落在當地週末)、P22(日光節約起迄前後各兩日)、P23(退回之條件)、P25(1970~2037年八個時區對`Intl`)、P27(非數字之時刻);`api-downloadData` D1、D10、D16.

### W2 清理規則

- 剔除(計入`stats.invalid`):開、高、低、收、還原收盤任一不是正之有限number;最高小於最低;`timestamp`非有限數字;還原之開高低(`OpenAdj`、`HighAdj`、`LowAdj`)非正之有限數字(溢位或下溢;於比較同日之前剔除,不取代同日之有效列).
- 沒有還原收盤時取收盤:還原收盤陣列不存在,或其長度與`timestamp`不同(含空陣列;無從對應各日,日線照留);長度相符而個別為缺值者只剔除該日;同一當地日期依時刻留最後一筆(先剔除無效者);最高取`max(最高, 開, 收)`、最低取`min(最低, 開, 收)`;成交量非有限或為負者以0計;不剔除零量列.
- 單一擁有者:`src/parseChart.mjs`之`parseChart`.
- 測試:`unit-parseChart` P2~P6、P9、P11、P14、P17、P26(空陣列與長度不符);`api-downloadData` D4.

### W3 還原

- `f = AdjClose / Close`;`OpenAdj = Open * f`、`HighAdj = High * f`、`LowAdj = Low * f`(High與Low為清理後之值);`CloseAdj = AdjClose`.欄位次序:`time, Open, High, Low, Close, Volumn, AdjClose, OpenAdj, HighAdj, LowAdj, CloseAdj`.不四捨五入.
- 測試:`unit-parseChart` P1、P5、P11、P17;`test/tools/liveChart.mjs` L1(手動).

### W4 除權息與分割事件

- `events.dividends`與`events.splits`取在`[timeStart, timeEnd]`內者(日期優先取事件之`date`,未給或為`null`則取鍵,給了而非有效時刻者略過該筆、不改取鍵;鍵只收十進位整數字串`/^-?\d+$/`〔1970年以前為負〕,其餘如空字串、純空白、十六進位者無日期而略過,同其他無效之事件;不以`Number()`直接轉換,其對空字串得0),時刻換算為日期之規則同W1(同一函數),依日期排序;`amount`、`numerator`、`denominator`須為正之有限數字;`splitRatio`由分子與分母組成.只在`opt.useEvents === true`時由`downloadData`回傳;`saveData`之檔恆含事件.
- 來源之事件時刻為當地開盤(實例:一檔美股2020-08-31之分割為13:30 UTC),不是UTC午夜;依當地時區換算即正確,不另以UTC取日期.
- 測試:`unit-parseChart` P12、P18、P20(事件之鍵)、P23、P24(與日線同一規則)、P27、P28;`api-downloadData` D3、D16.

### W5 尚未收盤之當日列

- 預設剔除(`opt.useOpenBar === true`才保留):`meta.currentTradingPeriod.regular`有正之`start`與`end`,且現在早於`end`,則時刻不早於`start`之列剔除(計入`stats.openBar`).`useOpenBar`為嚴格鍵.
- 測試:`unit-parseChart` P13;`api-downloadData` D9.

### W7 請求:重試、逾時、Retry-After與停抓

- 皆由`w-dwdata-source`之`createRequester`處理(W25),本套件不自寫等待與計時;以下為本套件所給之設定與因而成立之行為.
- 一次下載最多1 + `retryTimes`(預設3)次請求;第i次重試前等`timeRetry * 3^(i-1)`毫秒(預設1、3、9秒),每次不超過`timeRetryMax`(預設60000);`timeRetry`為0時各次退避皆為0.429或503附`Retry-After`且不超過上限時改等其值(`timeRetry`為0時亦同,`retry`事件之`ms`為該值;來源明示之等待不因退避設為0而略過),等待期間同一主機之他呼叫亦等待.
- 重試:連線錯誤、逾時、HTTP 5xx、429、403、HTTP 2xx而回應不合格式、不跟隨之轉址(他源、超過5次、`Location`無法解析);不重試:404、400、其餘4xx、300與無`Location`之3xx、本體超過64 MiB.503之`Retry-After`超過`timeRetryMax`者不再重試(不停抓).
- `halted: true`:429之`Retry-After`超過`timeRetryMax`、429或403用盡重試,以及停抓期間而未送出者.
- **停抓**:上列前兩者成立後,同一行程內對該主機停抓至`Retry-After`所示之時間(無則10分鐘,至多24小時).其間之呼叫(含他代號、他入口、他份模組)於剩餘時間不超過其`timeRetryMax`時等待後送出;超過時不送出,回`kind: 'rateLimited'`、`httpStatus: null`、`code: null`、`halted: true`,`attempts`只計已送出者(未送出為0).
- 其餘失敗(5xx、不合格式、連線層、本體過大)用盡重試者不停抓:單一代號之異常回應不得擋住其他代號.
- 單一請求自送出至收完回應(含本體)超過`timeRequest`(預設30000,範圍1~300000)即中止.
- 測試:`api-requestChart` K1~K9、K13、K14、K16、K23(等待之計算)、K24(`timeRetry: 0`與`Retry-After`)、K26(停抓跨呼叫)、K27(其餘失敗不停抓)、K28(503);`api-downloadData` D5、D7、D17(停抓跨代號);`api-saveData` S5.

### W8 回應之分類(`classifyStatus`、`classify`)

- `classifyStatus`(2xx以外,本體已收完):`notFound`:404;`noData`:400而說明以`Data doesn't exist`起首;`badRequest`:其餘400;`rateLimited`:429;`blocked`:403;`invalidResponse`(重試):301、302、303、307、308帶`Location`而底層未跟隨者(他源、超過5次、無法解析),`httpStatus`為該3xx;`httpError`:其餘(5xx重試).
- `classify`(2xx):`ok`:`chart.result[0]`與其`meta`皆為物件;`notFound`:`chart.error.code`為`Not Found`;其餘`invalidResponse`(重試).
- 本體未收完者由底層分類:`timeout`(逾時之中止,或碼屬`ETIMEDOUT`、`UND_ERR_CONNECT_TIMEOUT`、`UND_ERR_HEADERS_TIMEOUT`、`UND_ERR_BODY_TIMEOUT`)、`network`(其餘)、`tooLarge`(本體超過64 MiB,碼`maxBodyBytes`).標頭已到而本體失敗:429與403依狀態分類(保住`Retry-After`與`halted`),其餘依本體之錯誤.
- 分類名之對映(`KINDS`):底層沒有`noData`,以`empty`表示;不合格式者以底層之`unknownFormat`表示,**不用底層之`invalidResponse`**(後者用盡重試即停抓同一主機);底層之`notRequested`為`rateLimited`.回傳、觀察事件與重試訊息之kind皆經`kindOf`,底層之名稱不外露.
- 錯誤碼:`err.cause.code`優先,其次`err.code`,非字串為`null`.
- 測試:`api-requestChart` K6、K7、K10、K13、K14、K16~K18、K29.

### W9 選項之檢測

- 三類:必須參數(`symbol`、`timeStart`、`timeEnd`、`name`)無效即拒;嚴格鍵(`endpoint`、`useEvents`、`useOpenBar`、`dayStart`、`fdData`與市場專屬之嚴格鍵)給了而無效或讀取拋錯即拒;執行參數(`retryTimes`、`timeRetry`、`timeRetryMax`、`timeRequest`、`timeInterval`、`timeSyncInterval`、`userAgent`、`useShowLog`、`onTrace`)無效改用預設(`opt.debug === true`時另警告,經wsemi之`getOptReader`).
- 訊息依dspec V19:`invalid <名稱>: must be <種類>`,不帶輸入值;`timeEnd`早於`timeStart`為`invalid timeEnd: must be a date string YYYY-MM-DD not earlier than timeStart`;列舉類用`one of`.
- README〈Options〉表為公開之對照:各選項之〈適用〉即各入口實際讀取之鍵(`getCode`只讀市場專屬之鍵與`debug`、`funLog`),各整數選項一鍵一列並寫明範圍(`retryTimes` 0~4294967295;`timeRetry`、`timeRetryMax`、`timeInterval` 0~2147483647;`timeRequest` 1~300000;`timeSyncInterval` 1~2147483647).增減選項、改範圍或改入口所讀之鍵時同步改表(E8、O9讀該表比對).
- 讀法皆為wsemi(1.9.91起)之`getOptReader`之讀取函數:嚴格鍵`rd.strict`(`endpoint`之轉換、期間、名稱與寫入目標之路徑用底層之`toEndpoint`、`checkTimes`、`checkName`、`readFdWrite`,W25);整數類執行參數`rd.int`(`iseint`判定、`cint`取值,K4;`-0`得0);其餘執行參數`rd`(`onTrace`以wsemi之`isfun`判定,預設`null`).本套件不另寫讀取或判定(原則14).
- 檢測之次序:opt本身(有嚴格鍵之三入口)→ name(saveData、syncData)→ symbol(含市場專屬之鍵)→ timeStart、timeEnd(downloadData)→ 嚴格鍵(endpoint、useEvents、useOpenBar、dayStart、fdData)→ 執行參數;皆先於任何連網、建夾、寫檔.核心之執行參數之`opt.debug`警告(呼叫使用端之`funLog`)晚於嚴格鍵之拒絕;已知例外:市場描述之`normalizeSymbol`若以`view.rd`讀市場專屬之執行參數,其警告於symbol之檢測時即發出(早於核心之嚴格鍵),市場描述宜以`view.strict`讀其專屬鍵.
- 單一擁有者:`src/opts.mjs`、`src/requestChart.mjs`之`readFetchOpts`、`src/downloadData.mjs`之`readDownloadStrict`與`readDownloadRun`、`src/saveData.mjs`之`readSaveStrict`、`src/syncData.mjs`之`readSyncInterval`、`src/createDwdata.mjs`之`readCode`、`readDownload`、`readSave`.
- 測試:`unit-opts` O1~O10(O9為整數選項之範圍與README表;O10為`onTrace`);`api-downloadData` D6~D8、D14;`api-saveData` S6、S7、S10、S17~S19;`api-syncData` Y1、Y6;`api-entrances` E12(執行參數之極值與無效值皆不拋)、E7(嚴格鍵之次序與debug警告之時點)、E8(讀取之次序與README表之〈適用〉).

### W10 請求之節制

- 同一行程之同一執行緒內,對**同一主機**(含埠)任兩次請求(含重試)之送出至少相隔`timeInterval`毫秒(預設700;0為不節制);前後兩次之`timeInterval`不同者取較大者;不同主機互不等待;並行呼叫依序通過.以單調時鐘計,每次之等待不超過上述間隔,不受系統時鐘往回撥影響.
- 同一主機之並行請求數不受限:底層之在途上限給其最大值1000(`INFLIGHT`).
- 由底層處理(W25);狀態之所在與範圍(不跨`worker_threads`)見W18.
- 測試:`api-requestChart` K11、K12、K20、K21、K30.

### W11 `downloadData`之回傳與錯誤語意

- 成功為日線陣列(或`{ rows, dividends, splits }`);無資料回`[]`(期間內無交易日、`notFound`、`noData`、全部列皆無效、放寬並夾住後`period2`不大於`period1`〔迄日早於1899-12-31〕而不送出請求);回應只有事件而無日線者:`rows`為空、事件照取(`useEvents`時回傳之),`saveData`視為無資料(不寫檔).
- 請求失敗回`undefined`並以`console.log`印出`can not get data for symbol[<代號>] kind[..] status[..] code[..] attempts[..]`(code見W19);`opt`本身、必須參數或嚴格鍵無效即reject.
- 測試:`api-downloadData` D1~D6、D10、D11、D15;`unit-parseChart` P18.

### W12 `saveData`:落檔、整檔原子覆寫

- 一個標的一個檔:`<fdData>/<name>/<檔名>`(檔名見W20);`name`須為單一資料夾名稱(底層之`checkName`,W25:wsemi之`chkPath(name, 'name', { nonBlank: true, segment: true })`,即非空字串、不含NUL、不為純空白〔含全形空白、不換行空白等〕、`isFileName`之Windows嚴格規則;訊息依層:`invalid name: must be a non-empty string`、`invalid name: must not contain a NUL character`、`invalid name: must be a non-blank string`、`invalid name: must be a single file or folder name (...)`).
- 每次呼叫皆重新下載自`dayStart`(預設1900-01-01)至UTC之明日之全部日線,以wsemi之`fsWriteTextAtomic`整檔覆寫;不追加、不續傳(還原價回溯改變).檔頭`{ v: 1, code, currency, exchangeTimezoneName, gmtoffset, dayStart, dayEnd, fetchedAt }`.
- 迄日(`dayEnd`)為wsemi之`addDay(<現在之UTC日>, 1)`(現在之時刻經`timers`);起日晚於該明日者,或`addDay`回`''`(現在之UTC日為9999-12-31,或時鐘超出0000~9999年)者,迄日取起日.與本機時區無關.
- 只有下載成功且有日線時才寫檔;無資料不寫檔、不覆蓋、不建夾;請求失敗不寫檔;寫檔失敗印`can not save file <路徑> code[<代碼>]`(代碼取wsemi之`getDiagBriefErr`之`errCode`,經`showCode`,無代碼為`null`;不印錯誤原文)而不拋(`status: 'failed'`、`kind: 'saveError'`).
- `fdData`為寫入目標之嚴格鍵(dspec K3例外〈寫入目標之路徑opt〉):以底層之`readFdWrite`(W25:`rd.strictPath('fdData', './data', { nonBlank: true, winName: true, wellFormed: true })`)讀取,給了而無效或讀取拋錯即拒,訊息為wsemi`chkPath`之分層訊息——非字串、空字串、讀取拋錯為`invalid opt.fdData: must be a non-empty string`,含NUL為`invalid opt.fdData: must not contain a NUL character`,純空白為`invalid opt.fdData: must be a non-blank string`,任一段為純空白為`invalid opt.fdData: must not contain a blank path segment`,於Windows任一段為不含副檔名之保留裝置名或尾端為點或半形空白為`invalid opt.fdData: must not contain a name that is reserved on Windows or ends with a dot or space`(與`fsWriteTextAtomic`之拒收同一判定;不先拒則下載1次後才以`saveError`失敗,dspec V17),含不成對之代理碼元為`invalid opt.fdData: must not contain a lone surrogate`(轉為UTF-8時換成U+FFFD,寫到他處);未給為`./data`.
- 純空白一律拒(`name`與`fdData`):全形空白、不換行空白等會建出名稱為空白之資料夾,半形空白者則下載後才寫檔失敗.`fileNameOf`刻意不帶`nonBlank`:代號之字元集不含空白.
- 寫入經wsemi 1.9.91之`fsWriteTextAtomic`:目標為資料夾、連結或特殊項目者於建暫存檔前即回`{ error }`(不經連結寫入、不重試),路徑以分隔字元結尾或為受保護之路徑者亦回`{ error }`(本套件之`fp`為`path.resolve`之絕對路徑且末段為`<代號>.json`,不會觸發);皆走`saveError`;不再有就地覆寫之退路(`fallbackOverwrite`已移除,本套件原即未用).
- 寫入之路徑於入口即`path.resolve`為絕對路徑(W15).
- 同一檔之並行寫入由使用端避免(README).
- 測試:`api-saveData` S1~S19(`name`之各層為S6;`fdData`之各層為S10;迄日之邊界為S15、S16;純空白為S17;Windows之名稱為S18;代理碼元為S19);`unit-checkPaths` C4、C5.

### W13 `syncData`

- 計時、不重入、停止與重新開始由底層之`createSync`處理(W25);本套件只給每輪所執行者(`src/syncData.mjs`之`makeSync`:以建立時之快照執行`saveWithSettings`).
- 建立時即檢測並取快照(同`saveData`;無效同步拋,未啟動計時器).`run()`立即執行一輪,其後每`timeSyncInterval`(預設6小時,正整數,上限2147483647,無效改用預設)一輪;某輪未結束時到點之下一輪略過(`syncSkip`);某輪失敗或拋錯只印出,下一輪再試.拋錯者由`makeSync`印`can not sync data for symbol[<代號>] <wsemi getDiagBriefErr之text摘要>`(底層之訊息不帶代號).
- **`stop()`**:①`run()`之後隨即(同一段同步程式內),或於`syncRun`之回調內呼叫者,該輪不執行、不送請求、無`syncDone`;②某輪進行中呼叫者,該輪照常完成並存檔(不中斷請求),惟不再送出觀察事件(含`syncDone`);③其後皆不再到點.
- **`run()`**:①`stop()`之後而舊輪未完者,於舊輪結束後立即執行新一輪,不並行、不等間隔;②未`stop()`而某輪進行中者,只重新起算間隔而不另執行;③重複呼叫只保留一個計時器.
- `syncDone`送出時該輪已結束:於其回調內呼叫`run()`即立即執行新一輪,呼叫`stop()`則不再有下一輪.
- 觀察回調:`syncRun`(含`n`)、`syncDone`(含`n`、`status`、`kind`;拋錯時`status: 'error'`、`kind: ''`)、`syncSkip`(`n`為進行中之輪之序號),並轉傳各輪請求之事件.
- 測試:`api-syncData` Y1~Y12(Y7為回調內之`stop()`;Y10為`syncDone`回調內之`run()`;Y11為`run()`後隨即`stop()`;Y12為進行中之`stop()`與再`run()`).

### W14 資料來源(非官方介面)

- 公開之圖表介面,非官方、無服務保證,不需金鑰;只送代號與期間.網址:`<endpoint><代號>?period1=<秒>&period2=<秒>&interval=1d&events=div%2Csplits`,`endpoint`預設`https://query1.finance.yahoo.com/v8/finance/chart/`.
- 測試:`api-requestChart` K1;`api-downloadData` D1;`test/tools/liveChart.mjs`(手動).

### W15 opt本身與快照(四入口一致)

- 每入口一個讀取函數:`getOptReader('<pkg> <函數名>', opt, { keys })`(wsemi 1.9.91),`keys`為該入口所讀之核心鍵與市場專屬之鍵(去重),於入口依序各讀一次(只讀一般物件之自有屬性,不讀繼承鍵;每鍵只取一次描述子,Proxy之各鍵只經`getOwnPropertyDescriptor`陷阱,另為判型觸發`getPrototypeOf`一次;存取器呼叫一次)而快取;其後嚴格鍵、執行參數、轉傳之值與市場之視圖皆讀同一份快取,不改寫呼叫端之opt(V9、V11、K4).鍵數之上限為wsemi之1024(核心之鍵約15個,市場專屬之鍵為程式常數).
- `keys`不含`debug`與`funLog`(dspec V11):由`getOptReader`於全部業務鍵之後讀`debug`,`funLog`只於`debug`為`true`時才讀.站點:`src/downloadData.mjs`之`DOWNLOAD_KEYS`(`SAVE_KEYS`與`src/syncData.mjs`之鍵由其衍生)、`src/createDwdata.mjs`之`readCode`、`src/requestChart.mjs`之`getFetchOpts`,皆已套;市場描述之`optKeys`列入此兩鍵者,由`src/createDwdata.mjs`之`keysOf`濾除(`RESERVED_KEYS`),讀取之次序與次數同未列入者.盤點指令:`git grep -nE "'(debug|funLog)'" -- src`,程式碼之命中應只有`RESERVED_KEYS`一處(另一處為JSDoc).
- opt本身(dspec V4,使用者2026-11-30裁示丙):`undefined`/`null`視為未給;非一般物件(判定同wsemi`isPlainObj`)或不可讀時一般之鍵全取預設.`downloadData`、`saveData`、`syncData`有核心之嚴格鍵,於最前以wsemi之`rd.assertOpt()`拒`invalid opt: must be a readable object`(Promise之入口reject,同步之入口throw),使opt之判定先於一般參數;`getCode`之核心無嚴格鍵,視為未給——市場描述以`view.strict`讀其專屬鍵者,由`rd.strict`自動拒(同一訊息).
- 讀取拋錯之鍵(`rd.status`為`'unreadable'`):嚴格鍵即拒`invalid opt.<鍵>: must be <種類>`;執行參數改用預設(`opt.debug`時另警告,`reason: 'unreadable'`).
- 設定之快照:`downloadData`為`{ code, timeStart, timeEnd, endpoint, useEvents, useOpenBar, userAgent, useShowLog, fo, onTrace }`;`saveData`/`syncData`另有`name`、`dayStart`、`fp`(絕對路徑)、`timeSyncInterval`;內部函數只收快照.`syncData`於建立時取快照,每輪以同一快照執行.
- 單一擁有者:`src/opts.mjs`之`makeView`(市場鍵之白名單);`src/createDwdata.mjs`之`readerOf`、`readCode`、`readDownload`、`readSave`.
- 測試:`unit-opts` O3、O4、O6、O7;`api-entrances` E3、E4、E5、E8、E10(`optKeys`含保留鍵)、E11(警告之前綴);`api-saveData` S14;`api-syncData` Y5、Y8.

### W16 HTTP之請求(Node內建fetch)

- 由底層以Node內建之`fetch`送出(W25):`GET`,標頭`User-Agent`、`Accept: application/json`,轉址由底層處理(`redirect: 'sameOrigin'`);計時器涵蓋標頭與本體.本體至多64 MiB(超過者`tooLarge`,不重試),以UTF-8解碼(去BOM)後不看`Content-Type`一律試`JSON.parse`.不依賴axios;不提供注入`fetch`之選項(測試打本機假伺服器);代理不另設選項.
- 轉址:只跟隨同源者,至多5次(同一次嘗試內之各跳不另經節制);**不向他源送出任何請求**.不跟隨者依W8分類.300不跟隨.
- `Retry-After`由底層解析:非負整數秒(位數過多而非有限者略去)與三種HTTP日期(IMF-fixdate、rfc850、asctime);多值依文法逐項解析(日期內之逗號不切開),略去不合之項、取有效者之最長;全無效為無;過去之日期為0.
- `opt.userAgent`:`/^[\x21-\x7E](?:[\x20-\x7E]{0,254}[\x21-\x7E])?$/`(可見ASCII,首尾非空白),否則改用預設(含控制字元或非Latin-1者無法送出;首尾空白會被`fetch`修剪,檢測之值與送出之值不同,K4).底層對不合者拋錯,故須於入口先判.
- `opt.endpoint`(下載來源之嚴格鍵;底層之`toEndpoint`):原字串須以`http://`或`https://`接主機起首,不得含空白、控制字元、反斜線、`?`、`#`,主機段不得含`@`(含空之帳密,如`http://:@h/`;路徑之`@`可用),須可解析;使用之值取自解析結果`origin + pathname`(補`/`),檢查之值即使用之值;訊息`invalid opt.endpoint: must be an http or https URL without credentials, query, fragment or spaces`.
- fetch另送之標頭(`accept-language: *`、`sec-fetch-mode: cors`、`accept-encoding: gzip, deflate`)不另設;是否影響被擋由`test/tools/liveChart.mjs`觀察.
- 單一擁有者:`src/requestChart.mjs`之`requestChart`(設定)、`classifyStatus`、`classify`、`isUserAgent`.
- 測試:`api-requestChart` K1、K8、K9、K15~K19、K29;`api-downloadData` D14.

### W17 不自寫wsemi已有之讀取與判定(已改用,原則14)

- 規則:opt之讀取(快照、嚴格、整數、opt本身之狀態)一律經wsemi之`getOptReader`(`rd`、`rd.strict`、`rd.strictPath`、`rd.int`、`rd.read`、`rd.status`、`rd.opt`、`rd.assertOpt`);一般物件之判定經`isPlainObj`;檔名之一段經`chkPath`(含`{ segment: true }`).值是否為`Error`經`isErr`、是否為函數經`isfun`;時刻換日經`date2dayTZ`(含現在之UTC日與單一偏移之換算).家族共用者另見W25.本套件只留白名單(`makeView`)與檔名之加前綴(`fileNameOf`).
- `lodash-es`由`wsemi`帶入,本套件直接匯入(`src/parseChart.mjs`之`get`)而不於`package.json`宣告(使用者之全域規定:自有套件帶入之第三方套件免宣告).
- 現況:wsemi 1.9.91(主控第774項)提供後,第789項已刪除自寫之`checkOpt`、`snapOpt`、`rdStrict`、`rdInt`、`snapReader`、`READ_FAILED`、`isPathRoot`、`isPathName`、`MSG_NAME`、`SEGMENT_OPT`,不留相容.
- 盤點指令:`git grep -nE "getPrototypeOf|hasOwnProperty|isFileName|iseint|cint\(|READ_FAILED|snapOpt|rdStrict|rdInt|snapReader|checkOpt" -- src`;站點全集(第789項後):程式碼只有`src/createDwdata.mjs`之`checkMarket`之`own`一處(`hasOwnProperty`,刻意不套:市場描述須拒存取器,`getOptReader`會呼叫getter,語意不同),其餘命中皆為註解.

### W18 全域節制與停抓

- 節制與停抓之狀態由底層存於`globalThis[Symbol.for('w-dwdata-source.gate.v1')]`,以主機為鍵:同一行程之同一執行緒內,本套件之各份模組(市場套件之dist各自內嵌本核心),以及其他以該底層送請求之套件,對同一主機共用同一節制與停抓.`worker_threads`之各執行緒各有其`globalThis`而各自節制,刻意不跨執行緒(須由使用端錯開,README記明).
- 理由:市場套件之`main`為dist,dist內嵌核心時兩個bundle各有模組層之狀態,「npm去重即共用」不成立.
- 注入之時鐘各有各之狀態,故測試換上新之假時鐘即為全新之狀態;以真時鐘跑之測試以`w-dwdata-source/test/tools/resetGates.mjs`重設.
- **核心之任何修正須待市場套件重建發布,才到達以其`main`引用者**:核心發布即連動重建市場套件.
- 單一擁有者:`w-dwdata-source`(本套件不讀寫該狀態).
- 測試:`api-requestChart` K20、K26;`api-downloadData` D17.

### W19 診斷輸出之遮罩

- `console.log`分兩類:失敗之訊息恆印(`can not get data`、`can not save file`、`can not sync data`,README〈Return values and errors〉、〈saveData〉、〈syncData〉所載);其餘(重試、`invalid response`、進度與結果)只在`opt.useShowLog`為`true`時印.盤點指令:`git grep -n "console.log(" -- src`(扣JSDoc之`@example`):恆印者3處,依`useShowLog`者6處.
- 遠端字串(`chart.error.code`)進log前先截80個UTF-16碼元(不少於40個字元;免得處理極長之字串),經wsemi之`maskDiagCtrl`(控制字元換成`?`)並截至40字元(底層之`showCode`,W25);`syncData`之拋錯印wsemi之`getDiagBriefErr(err, { format: 'text', nested: ['cause'] })`(類別與碼,不含訊息);endpoint拒絕帳密,錯誤訊息不含輸入值(dspec D1~D3、V20).
- 測試:`api-downloadData` D12、D13、D15;`api-saveData` S9、S11;`api-syncData` Y5.

### W20 檔名對應

- 檔名為`<代號>.json`;不合wsemi之`chkPath(…, { segment: true })`(即`isFileName`之Windows嚴格規則)者(第一段為保留裝置名,如`CON.json`、`CON.DE.json`、`COM0.json`)加前綴`_`(主控裁示甲;加前綴為本套件之規則),再驗最終檔名;回傳之`fp`為實際之路徑,檔內之`code`為代號本身.
- 加前綴後之再驗為防禦分支:通用代號規則之字元集內不可達(`unit-checkPaths` C5窮舉長度1~4之全部代號).
- 單一擁有者:`src/checkPaths.mjs`之`fileNameOf`.
- 測試:`unit-checkPaths` C4、C5;`api-saveData` S8、S13.

### W21 市場描述之契約

- `createDwdata(market)`(工廠,同步拋錯):`market`須為一般物件(wsemi`isPlainObj`;含他realm之一般物件);`pkg`、`optKeys`、`normalizeSymbol`各為自有之資料屬性(不讀繼承鍵;存取器、讀取拋錯即拒`invalid market: must be a readable object`),各讀一次後凍結.
- `pkg`:`/^[a-z0-9][a-z0-9-]{0,48}$/`(作為getOptReader之前綴,加函數名不逾64字元);`optKeys`:可省略(`[]`),須為非空字串之陣列(讀一次之副本);`normalizeSymbol`:函數.
- `normalizeSymbol(symbol, view)`:不帶接收者同步呼叫;拋Error原樣拋出,拋其他值改拋`invalid symbol: must be a valid symbol`(判定為wsemi之`isErr`,不自寫:不以`Symbol.toStringTag`為準,含他realm之Error及其改寫標籤之子類;判不出者〔判定即拋錯〕視為非Error);回傳須為原始字串且`toYahooSymbol(r) === r`,否則`invalid market.normalizeSymbol: must return a normalized Yahoo symbol`;`view.rd`(wsemi讀取函數加白名單:`rd`、`int`、`read`、`status`,另帶`opt`、`debug`、`funLog`)/`view.strict`(即`rd.strict`)只能讀`optKeys`所列之鍵(否則`invalid market.optKeys: must include every key read by normalizeSymbol`).
- `isErr`之已知界限(接受):具字串`message`與`name`之類別實例視為Error(未繼承Error之自訂錯誤類別原樣拋出);`Symbol.toStringTag`為`'Error'`且不可改寫之物件仍判為Error;讀取標籤即拋之Error,與`message`非字串而標籤不可改寫之Error判為非Error.市場描述為使用端自寫之程式,其所拋之值不是外來資料.
- 使用端回呼之回傳為Promise時,其拒絕一律標記為已處理,不成為未處理之拒絕.站點全集:`normalizeSymbol`(`normalizeCode`自行標記,並以回傳不合拒收)、`onTrace`(wsemi `getTrace`標記)、`funLog`(wsemi `getOptReader`標記).
- `getCode`由核心工廠提供(市場套件不另寫).
- 單一擁有者:`src/createDwdata.mjs`之`checkMarket`、`normalizeCode`;`src/opts.mjs`之`makeView`.
- 測試:`unit-yahooSymbol` Y3~Y7、Y9(回傳被拒之Promise)、Y10與Y11(所拋之值之判定);`api-entrances` E2、E6、E10.

### W22 通用之Yahoo代號規則

- 只收ASCII,`/^\^?[A-Za-z0-9&]+(?:[.\-=][A-Za-z0-9&]+){0,3}$/`,長度1~24,先驗格式再轉大寫;不補後綴、不改股別之寫法;訊息`invalid symbol: must be a Yahoo symbol like 'AAPL', 'BRK-B', '2330.TW' or '^GSPC'`.`WDwdataYahoo()`以`YAHOO_MARKET`(`pkg: 'w-dwdata-yahoo'`、`optKeys: []`)使用之.
- 單一擁有者:`src/yahooSymbol.mjs`.
- 測試:`unit-yahooSymbol` Y1、Y2、Y8(以獨立之判定隨機對拍2萬筆);`api-entrances` E1.

### W23 日期處理用wsemi之日期函數,不自寫曆法運算

- 規則(使用者2026-12-03裁示,第846項):日期之判定與加減用wsemi之日期函數(`isday`、`istime`、`addDay`等);`dayjs`由wsemi統一提供,本套件不宣告亦不直接`import`.
- 已用wsemi:`src/parseChart.mjs`之`dayOfZone`(`date2dayTZ`:時刻依IANA時區名換日)、`src/saveData.mjs`之迄日(`addDay`)與`dayStart`之檢測(`isday`)、`src/parseChart.mjs`之`toLocalDay`與`src/saveData.mjs`之現在之UTC日(`date2dayTZ`,時區名為`UTC`)、`test/tools/chartData.mjs`與`test/unit-parseChart.test.mjs`之逐日列舉(`addDay`).
- 刻意保留(wsemi無對應):`src/parseChart.mjs`之`toLocalDay`先以epoch秒加固定之UTC偏移秒(只供時區名不可用時之退回路徑);`src/downloadData.mjs`之`downloadDataDetail`之`period1`、`period2`(已驗證之日字串之UTC午夜轉epoch秒,再放寬整數天之秒數);`src/saveData.mjs`之`fetchedAt`(`toISOString`).期間之檢測(`checkTimes`)與`Retry-After`之日期屬底層(W25).
- 盤點指令:`git grep -nE "Date\.UTC|setUTC|getUTC|Date\.parse|new Date\(|86400|from 'dayjs" -- src test`;`src`之命中為`downloadData`之`period1`、`period2`與`saveData`之`fetchedAt`共3處;`test`之命中為期望值(手寫之獨立判定)、固定之時刻、`unit-parseChart`之`intlWall`、`secAt`(以`Intl.DateTimeFormat`另算之期望值),以及`test/tools/chartData.mjs`之`tsLocal`(合成資料之當地日時分轉epoch秒;wsemi無對應).
- 測試:`api-saveData` S1、S15、S16;`unit-parseChart` P7、P8、P16、P21~P25;`api-downloadData` D1.

### W25 請求、同步與選項檢測用家族共用底層(`w-dwdata-source`)

- 規則(原則14):同家族下載套件共用之件一律用底層之具名匯出,不自寫:`createRequester`(W7、W10、W16、W18)、`createSync`(W13)、`realTimers`(`src/runtime.mjs`)、`toEndpoint`、`checkTimes`、`checkName`、`readFdWrite`、`showCode`.本套件只留屬於此來源者:回應之分類(W8)、分類名與事件之對映、選項之預設與範圍、代號、解析、存檔之內容與口徑.
- 匯入一律寫`w-dwdata-source/src/WDwdataSource.mjs`(具名匯出只在此檔);打包時內嵌於產物(同家族各套件同一寫法;`toolg/gDistRollup.mjs`之`external`與`globals`只列Node內建之`path`、`fs`、`zlib`、`crypto`),`main`因而沒有Node版本之限制.節制與停抓之狀態存於`globalThis`,各自內嵌者仍共用.
- **底層之設定無效即同步拋錯,故交給底層之值須先落在其範圍**(使用者之執行參數無效一律改用預設而不拋,W9):`retryTimes`之上限(4294967295)大於底層者(2147483647),以`RETRY_TIMES_MAX`夾住;`timeRequest`、`timeRetry`、`timeRetryMax`、`timeInterval`、`timeSyncInterval`、`userAgent`於讀取時即限於底層之範圍內.增加執行參數或底層改範圍時須重核.
- 對映之站點皆在`requestChart`:`kindOf`(W8)、`onTrace`(事件原樣轉送,只換kind;不足1毫秒之`gate`略去——真時鐘下未曾等待者底層亦送)、`log`(只換kind)、回傳(停抓而未送出者之`httpStatus`與`code`為`null`:前一次嘗試之值不代表本次).
- `runtime.timers`為測試之注入接縫,各處於使用當下取用;測試以`test/tools/fakeClock.mjs`換上底層之假時鐘(`createFakeTimers`).
- 底層之行為不足者提回饋,不在本套件繞道或重寫.
- 盤點指令:`git grep -n "w-dwdata-source/src" -- src toolg`(`src`之匯入6處:`createDwdata`、`downloadData`、`requestChart`、`runtime`、`saveData`、`syncData`各1;`toolg`2處);`git grep -nE "fetch\(|setTimeout|setInterval|AbortController|performance\.now|Date\.now" -- src`(程式碼之命中應只有`rq.fetch(`一處).
- 測試:`api-requestChart` K10、K13、K20、K26~K30;`api-syncData` Y4、Y7、Y10~Y12;`api-entrances` E12;`api-downloadData` D14、D17;`api-saveData` S6、S10、S17~S19.

## 站點與判準

- 資料之實測站點(台股、美股之筆數、除權息、零量列等)屬各市場套件之帳本;本套件之連網核對見`test/tools/liveChart.mjs`(L1~L4).
- fetch對原型(axios)之逐列對照(本機假伺服器;第766項之實測):主控之12列與表外17列,本套件之預期結果與測試名見`sgud/state/state.md`.
- 未實測:三個`UND_ERR_*`逾時碼之實際觸發(須連到不回應之外部位址;以拋出同形錯誤之`fetch`替身逐碼斷言,K10);HTTPS經代理.

## 破壞性變更紀錄

- 晚於1.0.29之版本(改前、改後與改法見README〈Breaking changes〉):請求層與定時同步改用`w-dwdata-source`(W25)——停抓跨呼叫生效(W7)、503之`Retry-After`(W7)、節制以主機為單位且前後取較大者(W10)、轉址不向他源送出且至多5次(W16)、本體上限64 MiB(W16)、觀察事件增`wait`、`halt`、`syncSkip`(W13、W25)、`stop()`與`run()`之語意(W13);`fdData`含不成對之代理碼元改拒(W12).內部:`src/timers.mjs`、`parseRetryAfter`、`classifyResult`、`requestOnce`、`waitGate`、`resetGate`、`readFdData`、`checkName`、`checkTimes`、`toEndpoint`、`showCode`自本套件刪除(以深層路徑引用者改用底層之同名匯出).
- 晚於1.0.26之版本(改前、改後與改法見README〈Breaking changes〉):日期改依時區名逐筆換算,以當地午夜為時間戳之標的日期更正(W1、W4);還原收盤陣列為空或長度不符者日線照留(W2);`fdData`於Windows另拒保留裝置名與尾端為點或空白之段(W12);`normalizeSymbol`所拋之值改以wsemi之`isErr`判定(W21);`invalid response`只在`useShowLog`時印、寫檔失敗之訊息加代碼(W12、W19).內部:`src/opts.mjs`之`rejectOpt`刪除,改用`rd.assertOpt()`(W15).
- 晚於1.0.25之版本(改前、改後與改法見README〈Breaking changes〉):純空白之`name`與`opt.fdData`改拒(W12);`syncDone`之回調內呼叫`run()`立即執行新一輪(W13);`normalizeSymbol`所拋之他realm之Error原樣拋出(W21);來源事件之鍵非十進位整數字串者略過(W4).
- 1.0.1之後之下一版(第789項,改用wsemi 1.9.91):①`getCode`於市場不讀嚴格鍵時(如`WDwdataYahoo()`、無專屬選項之市場)不再拒非一般物件或不可讀之opt,改為視為未給(dspec V4丙);市場以`view.strict`讀專屬鍵者(如台股之`market`)仍拒,惟代號格式之錯誤先於opt之錯誤(normalizeSymbol先驗代號者);②`name`之訊息由`invalid name: must be a single folder name (non-empty, ...)`改為wsemi`chkPath`之三層(`must be a non-empty string`/`must not contain a NUL character`/`must be a single file or folder name (...)`);③`opt.fdData`之訊息由`must be a non-empty string without NUL characters`改為`must be a non-empty string`/`must not contain a NUL character`;④opt與市場描述之一般物件判定改為wsemi`isPlainObj`(他realm之一般物件可用);opt之Proxy只經`getOwnPropertyDescriptor`(`get`陷阱拋錯者不再使該鍵為讀取拋錯);⑤`saveData`之目標為連結時不經之寫入而回`saveError`(wsemi 1.9.91之`fsWriteTextAtomic`);⑥市場之`view.rd`增`int`、`status`、`opt`,內部之`snapOpt`、`rdInt`等刪除(以深層路徑引用`src/opts.mjs`者須改用wsemi之`getOptReader`).
- 1.0.0(首版,自市場套件之原型抽出):相對原型之刻意差異——opt不可讀或非一般物件即拒(原型:視為未給)、`fdData`無效即拒(原型:改用預設)、嚴格鍵之讀取拋錯即拒(原型:視為未給)、`endpoint`收嚴、`gmtoffset`不轉換數字字串、多值`Retry-After`取最長(原型:取第一個)、`ECONNABORTED`不視為逾時、`timeRequest`上限300000、`userAgent`收嚴、跨來源轉址判`invalidResponse`、300不跟隨、保留裝置名之檔名加前綴`_`、各訊息依V19改寫.
