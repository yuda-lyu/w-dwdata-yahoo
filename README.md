# w-dwdata-yahoo
A download tool for daily bars of the Yahoo chart endpoint: download, clean, adjust and save.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-dwdata-yahoo.svg?style=flat)](https://npmjs.org/package/w-dwdata-yahoo) 
[![license](https://img.shields.io/npm/l/w-dwdata-yahoo.svg?style=flat)](https://npmjs.org/package/w-dwdata-yahoo) 
[![npm download](https://img.shields.io/npm/dt/w-dwdata-yahoo.svg)](https://npmjs.org/package/w-dwdata-yahoo) 
[![npm download](https://img.shields.io/npm/dm/w-dwdata-yahoo.svg)](https://npmjs.org/package/w-dwdata-yahoo) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-dwdata-yahoo.svg)](https://www.jsdelivr.com/package/npm/w-dwdata-yahoo)

## 定位
Yahoo圖表端點日線下載、清理、還原、落檔與同步之共用核心

## 何時用 / 不適用
- 適用:以 Yahoo 代號(如 `AAPL`、`2330.TW`、`^GSPC`)下載指定期間之日線,並取得依除權息與分割還原之價格.
- 適用:把某代號之日線整檔覆寫存成 JSON 檔,或定時同步長期更新.
- 適用:自訂市場之代號規則,以 `createDwdata(market)` 建立同樣之下載、存檔、同步與取代號函數.
- 不適用:台股、美股之代號轉換(如 `2330` 補成 `2330.TW`、`BRK.B` 轉成 `BRK-B`)不在本套件,請用 `w-dwdata-twstock`、`w-dwdata-usstock`.
- 不適用:只提供日線,分鐘等其他週期不支援;幣安之 K 線請用 `w-dwdata-binance`.
- 不適用:瀏覽器端(僅 Node.js,落檔使用 `fs`).

## API 一覽
<!-- wpt:api:start files=WDwdataYahoo.mjs,createDwdata.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WDwdataYahoo |  | 以通用之Yahoo代號規則建立下載、存檔、同步與取代號之函數(核心單獨使用；無市場專屬之選項)。 |
| checkMarket | market | 檢測市場描述並取其快照(內部使用；工廠同步拋錯)。market須為一般物件(wsemi之isPlainObj：原型為Object.prototype或null，含他realm之原生Object原型；判型即拋錯之已撤銷之Proxy亦拒)，pkg、optKeys、normalizeSymbol各為自有之資料屬性(不讀繼承鍵；讀取拋錯、存取器、已撤銷之Proxy皆拋'invalid market: must be a readable object')，各讀一次後凍結。 |
| normalizeCode | m, symbol, view | 以市場描述之normalizeSymbol轉換代號並另驗其回傳(內部使用)：normalizeSymbol不帶接收者同步呼叫；拋Error者原樣拋出(其訊息由市場描述負責，固定且不帶值；判定為wsemi之isErr，含他realm之Error與具字串message與name之類別實例)，拋其他值(含判定不出者)者改拋'invalid symbol: must be a valid symbol'；回傳須為原始字串且合通用之Yahoo代號規則並已大寫(冪等)，否則拋'invalid market.normalizeSymbol: must return a normalized Yahoo symbol'(誤回傳Promise者亦同，其拒絕標記為已處理)。 |
| readCode | m, symbol, opt | getCode之檢測與轉換(內部使用)：代號(含市場專屬之鍵)。核心無嚴格鍵，故opt非一般物件或不可讀時依V4丙視為未給(不拒)；市場描述以view.strict讀其專屬鍵時，即經rd.strict拒'invalid opt: must be a readable object'。 |
| readDownload | m, symbol, timeStart, timeEnd, opt | downloadData之檢測與快照(內部使用；無效即拋)：opt本身(非一般物件或不可讀即拒) → 代號(含市場專屬之鍵) → timeStart、timeEnd → 嚴格鍵(endpoint、useEvents、useOpenBar) → 執行參數。 |
| readSave | m, fn, name, symbol, opt | saveData與syncData之檢測與快照(內部使用；無效即拋)：opt本身(非一般物件或不可讀即拒) → name → 代號(含市場專屬之鍵) → 嚴格鍵(endpoint、useEvents、useOpenBar、dayStart、fdData) → 執行參數(syncData另有timeSyncInterval)；檔案之路徑於此時即轉為絕對路徑。 |
| createDwdata | market | 依市場描述建立下載、存檔、同步與取代號之函數(工廠；市場描述無效時同步拋錯)。 |

<!-- wpt:api:end -->

## Installation

### Using npm(ES6 module):
```alias
npm i w-dwdata-yahoo
```

#### Example:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-dwdata-yahoo/blob/master/g-saveData.mjs)]
```alias
import WDwdataYahoo from 'w-dwdata-yahoo'

async function test() {

    let wdd = WDwdataYahoo()

    //代號(不連網)
    console.log(wdd.getCode('brk-b'))
    // => BRK-B

    //下載日線(含兩端, 以交易所當地之日期)
    let rows = await wdd.downloadData('AAPL', '2020-01-01', '2020-01-31')
    console.log(rows.length, rows[0].time)
    // => 21 2020-01-02T00:00:00

    //存檔(每次整檔覆寫): ./data/us/AAPL.json
    let r = await wdd.saveData('us', 'AAPL', { fdData: './data', useShowLog: true })
    console.log(r.status, r.n, r.first, r.last, r.fp)
    // => saved <列數> 1980-12-12 <末日> <絕對路徑>

    //定時同步(預設每6小時整檔覆寫一次)
    let p = wdd.syncData('us', 'AAPL', { fdData: './data' })
    p.run()
    // ...
    p.stop()

}
test()
```

## 用法

下例以本機假伺服器代替資料來源,離線可執行(會寫入 `./data/us/AAPL.json`);實際使用時不給 `endpoint`,即向來源請求(需連網).

```alias
import http from 'http'
import WDwdataYahoo from 'w-dwdata-yahoo/src/WDwdataYahoo.mjs'

let { getCode, downloadData, saveData } = WDwdataYahoo()

//代號(不連網)
console.log(getCode('brk-b'))
// => BRK-B

//本機假伺服器: 回應兩個交易日之合成日線
let ts = (day) => Date.parse(`${day}T14:30:00Z`) / 1000
let body = {
    chart: {
        result: [{
            meta: { currency: 'USD', gmtoffset: -18000 },
            timestamp: [ts('2020-01-02'), ts('2020-01-03')],
            indicators: {
                quote: [{ open: [10, 11], high: [12, 13], low: [9, 10], close: [11, 12], volume: [1000, 2000] }],
                adjclose: [{ adjclose: [5.5, 6] }],
            },
        }],
        error: null,
    },
}
let server = http.createServer((req, res) => res.end(JSON.stringify(body)))
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
let opt = { endpoint: `http://127.0.0.1:${server.address().port}/v8/finance/chart/`, timeInterval: 0 }

//下載日線(含兩端)
let rows = await downloadData('aapl', '2020-01-01', '2020-01-31', opt)
console.log(rows.length, rows[0].time, rows[0].Close, rows[0].CloseAdj, rows[0].OpenAdj)
// => 2 2020-01-02T00:00:00 11 5.5 5

//存檔(整檔覆寫)
let r = await saveData('us', 'aapl', { ...opt, fdData: './data' })
console.log(r.status, r.n, r.first, r.last)
// => saved 2 2020-01-02 2020-01-03

server.close()
```

## Core and markets

本套件為共用核心：請求、重試、節制、解析、還原與落檔皆在此；各市場之代號規則(補後綴、股別寫法、市場專屬之選項)由市場描述注入。

- `WDwdataYahoo()`(預設匯出)：以**通用之 Yahoo 代號規則**建立 `{ downloadData, saveData, syncData, getCode }`，可單獨使用。
- `createDwdata(market)`：以自訂之市場描述建立同樣之四個函數，以深層路徑引用：`import createDwdata from 'w-dwdata-yahoo/src/createDwdata.mjs'`。

市場描述 `market` 為一般物件(判定同 wsemi `isPlainObj`；各鍵為自有之資料屬性，於工廠內各讀一次後凍結；不讀繼承鍵；存取器、讀取拋錯、已撤銷之 Proxy 皆拒 `invalid market: must be a readable object`)：

| 鍵 | 規則 | 無效時(工廠同步拋錯) |
|---|---|---|
| `pkg` | 套件名，`/^[a-z0-9][a-z0-9-]{0,48}$/`，為 `opt.debug` 警告之前綴 | `invalid market.pkg: must be a lowercase package name of at most 49 characters` |
| `optKeys` | 市場專屬之 opt 鍵名陣列(可省略，即 `[]`)，核心一併納入 opt 之快照；`debug`、`funLog` 為保留鍵，列入者之讀取時機不變(見〈Options〉) | `invalid market.optKeys: must be an array of non-empty strings` |
| `normalizeSymbol(symbol, view)` | 把使用者給之代號轉為資料來源所用之代號；同步、不帶接收者呼叫；格式不合時自拋 `Error`(訊息固定、不帶值) | `invalid market.normalizeSymbol: must be a function` |

- `view.rd(key, def, check, desc, defDesc)`(wsemi `getOptReader` 之讀取函數，另有 `view.rd.int`、`view.rd.read`、`view.rd.status`、`view.rd.opt`、`view.rd.debug`、`view.rd.funLog`；執行參數：無效或讀取拋錯改用預設)與 `view.strict(key, def, check, desc)`(即 `rd.strict`；決定資料口徑：未給用預設，讀取拋錯或給了而無效即拋 `invalid opt.<key>: must be <desc>`，`opt` 非一般物件或不可讀即拋 `invalid opt: must be a readable object`)讀入口之同一份 opt 之快照；只能讀 `optKeys` 所列之鍵，讀其他鍵即拋 `invalid market.optKeys: must include every key read by normalizeSymbol`。
- `normalizeSymbol` 拋 `Error` 者原樣拋出；拋其他值者改拋 `invalid symbol: must be a valid symbol`。判定同 wsemi `isErr`：含他 realm 之 `Error`，以及具字串 `message` 與 `name` 之類別實例；判定時拋錯之值(如已撤銷之 Proxy)視為非 `Error`。
- 回傳另驗：須為原始字串、合通用之 Yahoo 代號規則且已大寫(冪等)，否則拋 `invalid market.normalizeSymbol: must return a normalized Yahoo symbol`(市場描述之錯不靜默送出或寫成檔名)；誤寫成 async 者回傳 Promise，亦拋此訊息，該 Promise 之拒絕標記為已處理，不成為未處理之拒絕。
- 市場套件之 dist 內嵌本核心；本核心之修正須待市場套件重建發布，才到達以其 `main`(dist)引用者。

## Symbols

通用之 Yahoo 代號規則(`WDwdataYahoo()`；市場描述之回傳另驗亦用之)：

- 只收 ASCII；`^`(指數)可選，其後為 1 ~ 4 段之字母、數字與 `&`，段與段之間以 `.`、`-` 或 `=` 分隔；長度 1 ~ 24；**轉為大寫**。例：`AAPL`、`brk-b` → `BRK-B`、`2330.TW`、`^GSPC`、`EURUSD=X`、`GC=F`、`M&M.NS`。
- **不補後綴、不改股別之寫法**：`2330` 照送(非台股之代號)、`BRK.B` 照送(來源以連字號表示股別，`BRK.B` 回 404 而 `downloadData` 得 `[]`)；需要市場專屬之轉換者，用對應之市場套件或自訂市場描述。
- 格式不合(非字串、非 ASCII、含空白、路徑或查詢字元、段數或長度超出)於連網前拋 `invalid symbol: must be a Yahoo symbol like 'AAPL', 'BRK-B', '2330.TW' or '^GSPC'`(訊息不帶輸入值)。
- 網址中之代號經 `encodeURIComponent`(`^GSPC` 為 `%5EGSPC`)。

## Data source

資料來源為公開之圖表介面(不需金鑰，只送出代號與期間)。**此為非官方介面，無服務保證**：格式、可用性、頻率限制與涵蓋之標的皆可能不預告改變或停止；資料之使用須遵守來源之服務條款，本套件不保證資料之正確、完整與即時。

## HTTP

- 以 Node 內建之 `fetch` 送出 `GET`(實測 Node 24.22.1)，不依賴 axios。送出之標頭：`User-Agent`(預設 `Mozilla/5.0`，`opt.userAgent` 可改，須為 1 ~ 256 個可見之 ASCII 字元與空白且首尾非空白，否則改用預設)、`Accept: application/json`；另有 fetch 自帶之 `accept-encoding: gzip, deflate`、`accept-language: *`、`sec-fetch-mode: cors`(不另設)。
- 回應不看 `Content-Type` 一律試解析 JSON(gzip、BOM 皆可)；單一請求之逾時(`opt.timeRequest`)涵蓋標頭與本體。
- **轉址**：只跟隨**同源**(與 `endpoint` 之協定、主機、埠皆相同)之 301、302、303、307、308，至多 5 次；指向他源、超過 5 次或 `Location` 無法解析者不跟隨，判為回應不合格式(`kind` 為 `invalidResponse`、`httpStatus` 為該 3xx，並重試)，**不向他源送出任何請求**。300 與無 `Location` 者為 `httpError`，不重試。同一次嘗試內之各跳不另經節制。
- **本體上限**：64 MiB(解壓後)。超過者中止接收，視為請求失敗(`kind` 為 `tooLarge`)而不重試。
- **代理**：Node 內建之 `fetch` 不讀 `HTTP_PROXY`、`HTTPS_PROXY`；要經代理者以 `NODE_USE_ENV_PROXY=1`(或 `--use-env-proxy`)啟動 Node(HTTP 端點經代理已觀察；HTTPS 經代理未驗證)。使用端以 `setGlobalDispatcher` 換掉全域之 dispatcher 時，行為(逾時、連線)隨之改變。
- **Fetch 禁用之埠**(如 6000)：`endpoint` 指向此類埠時必定連線失敗(重試後回 `undefined`)，請改用其他埠。

## Rows

`downloadData` 回傳之每列(各列之日期嚴格遞增)：

| 欄位 | 意義 |
|---|---|
| `time` | 交易所當地之交易日，`YYYY-MM-DDT00:00:00`(由來源時刻依交易所之時區名逐筆換算，見〈Time range and day boundary〉) |
| `Open`、`High`、`Low`、`Close` | 來源之價格：**已依分割調整、未依除權息調整**。`High` 取 max(最高, 開, 收)、`Low` 取 min(最低, 開, 收) |
| `Volumn` | 成交量(拼法沿用既有套件；缺值或負值以 0 計) |
| `AdjClose` | 來源之還原收盤：再依除權息調整 |
| `OpenAdj`、`HighAdj`、`LowAdj`、`CloseAdj` | 還原價 = 各價 × (`AdjClose` ÷ `Close`)；`CloseAdj` 恆等於 `AdjClose` |

清理規則：開高低收或還原收盤有缺(null)、非 number、非有限或不為正之日剔除；最高小於最低之日剔除；還原之開高低溢位或下溢(非正之有限數字)之日剔除；同一交易日有多筆時依時刻留最後一筆(先剔除無效者)；來源無還原收盤陣列，或其長度與 `timestamp` 不同(含空陣列)時，還原收盤取收盤；尚未收盤之當日列預設剔除(`opt.useOpenBar: true` 保留)。不對數值四捨五入。

## Adjusted prices and retroactive change

**還原價會回溯改變。** 每發生一次新的除息或分割，來源會重算其前**全部日期**之 `AdjClose`(與其衍生之各 `*Adj`)，`Close` 則只隨分割調整。因此：

- 兩次不同時間下載之同一日，`AdjClose` 可能不同；不可把不同次下載之還原價串接在一起使用。
- `saveData` 因此**每次重新下載自 `dayStart` 至今之全部日線，以暫存檔加改名之方式整檔覆寫**(不追加、不續傳)，同一檔內之還原價恆屬同一次下載(檔頭有 `fetchedAt`)；重跑不會有重複列。
- 需要「某一時點當時之還原價」者，須自行保留各次下載之檔；也可只用 `Close` 與事件(`useEvents: true` 取得 `dividends` 與 `splits`)自行還原。

## Time range and day boundary

- `downloadData(symbol, timeStart, timeEnd, opt)` 之 `timeStart`、`timeEnd` 為 `YYYY-MM-DD`，以**交易所當地之日期**比較，含兩端，`timeStart` 不得晚於 `timeEnd`，無效即拒。請求之期間前後各放寬(起日前 1 天、迄日後 2 天)後再依當地日期篩選。早於 1900-01-01 之起日視同 1900-01-01。
- 換日依回應之 `meta.exchangeTimezoneName`(交易所之 IANA 時區名)逐筆換算：各筆之偏移依其時刻(含日光節約)，日線與除權息、分割事件同一規則，故日期與查詢之季節無關。
- 時區名缺、非字串或 `Intl` 不接受者，改以 `meta.gmtoffset`(請求當下之偏移；須為有限之 number 且在 ±18 小時內，否則以 0 計)換算全部日期；此時以當地午夜為時間戳之標的，偏移與請求當下不同之期間，日期可能差一日。
- 驗證範圍：台股與美股權益類(如 `2603.TW`、`AAPL`、`BRK-B` 全史)曾以獨立資料逐日對拍無差異(其時間戳為開盤時刻，以時區名或以偏移換算之日期相同)；外匯、期貨等以當地午夜為時間戳者，以合成資料與實際之回應(`EURUSD=X`、`GC=F`，2026 年 3、6、7 月，於 12 月查詢)另以 `Intl` 逐日換算核對，日期與收盤價皆相同且無落在週末者；未以其他來源之日線對拍。

## Return values and errors

| 情形 | `downloadData` |
|---|---|
| 有資料 | 日線陣列(`opt.useEvents: true` 時為 `{ rows, dividends, splits }`) |
| **無資料**：期間內無交易日、無此代號(HTTP 404)、期間全在未來(HTTP 400 `Data doesn't exist`)、全部列皆無效 | `[]`(`useEvents` 時各為空陣列；回應只有事件而無日線者，`rows` 為空而事件照取) |
| **請求失敗**：重試後仍失敗、回應不合格式、轉址至他源、連線錯誤、逾時、被拒、本體過大、停抓期間而未送出(見〈Retry and rate limit〉) | `undefined`，並以 `console.log` 印出 `can not get data for symbol[..] kind[..] status[..] code[..] attempts[..]`(來源之錯誤碼經遮罩：控制字元換成 `?`，至多 40 字元) |
| `opt` 本身、必須參數或決定資料口徑之選項無效 | reject(先於連網，訊息不帶輸入值) |

## Retry and rate limit

- **請求間隔**：同一行程之同一執行緒內，對**同一主機**任兩次請求(含重試)之送出至少相隔 `opt.timeInterval` 毫秒(預設 700；0 為不節制)；前後兩次之值不同者取較大者。節制與停抓之狀態由 `w-dwdata-source` 存於 `globalThis`，**同一行程之同一執行緒內，本套件之各份模組(如兩個各自內嵌本核心之市場套件)共用同一節制**；`worker_threads` 之各執行緒與各行程各自獨立，並行時須由使用端錯開。
- **重試**：請求失敗時重試 `opt.retryTimes`(預設 3)次，第 i 次前等 `opt.timeRetry × 3^(i−1)` 毫秒(預設 1、3、9 秒，每次不超過 `opt.timeRetryMax`，預設 60 秒)；單一請求逾時 `opt.timeRequest`(預設 30 秒，1 ~ 300000)。重試之情形：連線錯誤、逾時、HTTP 5xx、429、403、HTTP 2xx 而回應不合格式、不跟隨之轉址；404、400 與其餘 4xx、300、本體過大不重試。
- **Retry-After**(429、503)：非負整數秒或 HTTP 日期(如 `Thu, 01 Jan 2015 00:00:00 GMT`；不存在之日期、時分超出範圍者為不合之項)；多個 `Retry-After` 被接合為以逗號分隔之一串者逐項解析，略去不合之項、取有效者之最長；不超過 `timeRetryMax` 時改等其值而不用退避之等待(`timeRetry` 為 0 時亦同)，其間同一主機之其他呼叫亦等待；超過時不再重試。標頭已到而本體失敗者，429 與 403 仍依狀態處理。
- **停抓**：429 之 `Retry-After` 超過 `timeRetryMax`、429 或 403 用盡重試時，`saveData` 回傳之 `halted` 為 `true`，且**同一行程內對該主機停抓**至 `Retry-After` 所示之時間(無則 10 分鐘，至多 24 小時)。其間之呼叫(含其他代號與其他入口)：剩餘時間不超過其 `timeRetryMax` 者等待後送出；超過者不送出，即為請求失敗(`downloadData` 為 `undefined`；`saveData` 為 `status: 'failed'`、`kind: 'rateLimited'`、`httpStatus: null`、`attempts: 0`、`halted: true`)。批次呼叫者見 `halted` 應停止後續請求(續送會延長封鎖)。

## Options

`opt` 以 wsemi `getOptReader` 讀取：`undefined`、`null` 視為未給；只讀一般物件(原型為 `Object.prototype` 或 `null`)之自有屬性，各入口把用到之各鍵於呼叫(`syncData` 為建立)時各讀一次存為快照，之後只讀快照(不改寫呼叫端之 `opt`；Proxy 之各鍵只經其 `getOwnPropertyDescriptor` 讀取，另為判定是否為一般物件取一次原型)。`opt` 給了而非一般物件(陣列、函數、類別實例等)或不可讀(已撤銷之 Proxy 等)時：`downloadData`、`saveData`、`syncData` 有下表「拒」之選項，於最前拒絕 `invalid opt: must be a readable object`；`getCode` 不讀這些選項，視為未給(市場套件之專屬選項為「拒」者亦拒)。

| 選項 | 預設 | 適用 | 意義 | 給了而無效(或讀取拋錯) |
|---|---|---|---|---|
| `endpoint` | `https://query1.finance.yahoo.com/v8/finance/chart/` | `downloadData`、`saveData`、`syncData` | 圖表介面之網址(含到 `chart/`，供測試或鏡像)；使用之值為解析後之來源加路徑(補結尾 `/`) | **拒** `invalid opt.endpoint: must be an http or https URL without credentials, query, fragment or spaces`(主機段含 `@` 者亦拒) |
| `useEvents` | false | `downloadData`、`saveData`、`syncData` | 是否回傳 `{ rows, dividends, splits }`(`saveData` 之檔恆含事件) | **拒** `invalid opt.useEvents: must be a boolean` |
| `useOpenBar` | false | `downloadData`、`saveData`、`syncData` | 是否保留尚未收盤之當日列 | **拒** |
| `dayStart` | `'1900-01-01'` | `saveData`、`syncData` | 下載之起日(預設即全部歷史) | **拒** `invalid opt.dayStart: must be a date string YYYY-MM-DD` |
| `fdData` | `'./data'` | `saveData`、`syncData` | 儲存之根資料夾(非空字串、不含 NUL、路徑本身與其任一段不為純空白〔含全形空白等〕；於 Windows 另不收任一段為不含副檔名之保留裝置名(如 `con`)或尾端為點或半形空白者；含不成對之代理碼元者亦不收；判定與訊息同 wsemi `chkPath` 之 `{ nonBlank: true, winName: true, wellFormed: true }`)；於呼叫(`syncData` 為建立)時即轉為絕對路徑 | **拒** `invalid opt.fdData: must be a non-empty string`(非字串、空字串、讀取拋錯)、`invalid opt.fdData: must not contain a NUL character`、`invalid opt.fdData: must be a non-blank string`、`invalid opt.fdData: must not contain a blank path segment`、`invalid opt.fdData: must not contain a name that is reserved on Windows or ends with a dot or space`、`invalid opt.fdData: must not contain a lone surrogate` |
| `userAgent` | `'Mozilla/5.0'` | `downloadData`、`saveData`、`syncData` | 請求之 User-Agent | 改用預設 |
| `retryTimes` | 3 | `downloadData`、`saveData`、`syncData` | 失敗後之重試次數，0 ~ 4294967295 之整數；見上節 | 改用預設 |
| `timeRetry` | 1000 | `downloadData`、`saveData`、`syncData` | 第一次重試前之等待(毫秒)，0 ~ 2147483647 之整數；0 只指退避之等待為 0，429 或 503 附 `Retry-After` 者仍依其秒數等待；見上節 | 改用預設 |
| `timeRetryMax` | 60000 | `downloadData`、`saveData`、`syncData` | 每次重試前等待之上限(毫秒)，0 ~ 2147483647 之整數；停抓期間願意等待之上限亦為此值；見上節 | 改用預設 |
| `timeRequest` | 30000 | `downloadData`、`saveData`、`syncData` | 單一請求之逾時(毫秒)，1 ~ 300000 之整數 | 改用預設 |
| `timeInterval` | 700 | `downloadData`、`saveData`、`syncData` | 對同一主機任兩次請求送出之最小間隔(毫秒)，0 ~ 2147483647 之整數，0 為不節制；見上節 | 改用預設 |
| `timeSyncInterval` | 21600000 | `syncData` | 同步間隔(毫秒)，1 ~ 2147483647 之整數 | 改用預設 |
| `useShowLog` | false | `downloadData`、`saveData`、`syncData` | 是否顯示重試、回應不合格式(`invalid response for symbol[..]`)與結果之 log；請求失敗與寫檔失敗之訊息不受其控制 | 改用預設 |
| `onTrace` | null | `downloadData`、`saveData`、`syncData` | 觀察回調 `(e)=>{}`：請求過程之事件 `wait`(節制或停抓之等待開始前)、`gate`(等待結束)、`attempt`、`result`、`retry`、`halt`(開始停抓)、`done`；`syncData` 另有 `syncRun`、`syncDone`、`syncSkip`(到點而前一輪未結束) | 改用預設 |
| `debug`、`funLog` | false、null | 全部 | `debug: true` 時無效之執行參數另經 `funLog`(或 `console.warn`)警告(固定詞彙，不含輸入值)；兩者於其他選項之後才讀，`funLog` 只於 `debug: true` 時讀取 | — |

- 必須參數(`name`、`symbol`、`timeStart`、`timeEnd`)無效即拒；**下載來源、決定資料口徑與寫入目標之選項**(表中「拒」者)給了而無效或讀取拋錯即拒(錯值會使資料靜默來自別處、形狀改變或寫到他處)；其餘為執行參數，無效改用預設。
- 整數類接受數字字串並轉為數值(如 `'3'`)；非整數、`Infinity`、`'0x10'`、負數、超出範圍者無效。
- 市場專屬之選項見各市場套件。

## saveData

`saveData(name, symbol, opt)`：存成 `<fdData>/<name>/<檔名>`，檔名為 `<代號>.json`(代號為來源所用之代號，如 `AAPL`、`BRK-B`、`^GSPC`)；**代號之第一段為 Windows 保留裝置名者**(`CON`、`PRN`、`AUX`、`NUL`、`COM0` ~ `COM9`、`LPT0` ~ `LPT9` 等，含 `CON.DE`)**加前綴 `_`**(`_CON.json`、`_CON.DE.json`)，回傳之 `fp` 為實際之路徑，檔內之 `code` 仍為代號本身。

- `name` 須可作為單一資料夾名稱(wsemi `chkPath(name, 'name', { nonBlank: true, segment: true })`：非空字串、不含 NUL、不為純空白〔含全形空白等〕、不含路徑分隔字元與冒號、不為 `.`、`..`、不含控制字元與 `<>:"|?*`、尾端不為點或空白、不為保留裝置名)，無效即拒，訊息依層：`invalid name: must be a non-empty string`、`invalid name: must not contain a NUL character`、`invalid name: must be a non-blank string`、`invalid name: must be a single file or folder name (...)`。
- 只有下載成功且有日線時才寫檔(wsemi `fsWriteTextAtomic` 原子寫入：中途中止時仍為原內容或完整新內容)；**無資料不寫檔、不覆蓋既有檔**；請求失敗不寫檔、不覆蓋既有檔；寫檔失敗(含目標已是資料夾或連結，不經連結寫入)以 `console.log` 印出 `can not save file <路徑> code[..]`(原因之代碼，如 `EISDIR`；無代碼者為 `null`)，回傳 `status: 'failed'`、`kind: 'saveError'`。
- 檔案(JSON，各列各佔一行)：`{ v: 1, code, currency, exchangeTimezoneName, gmtoffset, dayStart, dayEnd, fetchedAt, rows, dividends, splits }`。
- 回傳 `{ status, kind, httpStatus, attempts, halted, code, fp, n, first, last, nDividends, nSplits }`：`status` 為 `'saved'`、`'nodata'` 或 `'failed'`。批次下載時，見 `halted` 為 `true` 即應停止。
- 同一檔之並行寫入(兩個呼叫同時存同一代號)之先後由使用端避免。

## syncData

`syncData(name, symbol, opt)` 回傳 `{ run, stop }`：參數於建立時即檢測(無效同步拋錯，未啟動計時器)並存為快照(含絕對路徑)，建立後改動 `opt` 或工作目錄不影響；`run()` 立即執行一輪，其後每 `timeSyncInterval` 一輪；某輪未結束時到點之下一輪略過；某輪失敗只印出(錯誤之摘要，不含訊息)，下一輪再試。

- `stop()`：`run()` 之後隨即呼叫，或於 `syncRun` 之回調內呼叫者，該輪不執行、不送請求；某輪進行中呼叫者，該輪照常完成並存檔，但不再送出觀察事件(含 `syncDone`)；其後不再到點。
- `run()`：`stop()` 之後而前一輪未結束者，於該輪結束後立即執行新一輪(不並行)；未 `stop()` 而某輪進行中者，只重新起算間隔而不另執行；`syncDone` 送出時該輪已結束，於其回調內呼叫即立即執行新一輪。

## Tests

`npm test`(只連本機之假伺服器，不連來源)。連網之手動核對：`node test/tools/liveChart.mjs`(約 5 個請求；全部通過離開碼 0)。

## Known limitations

- 來源為非官方介面，其資料品質非本套件所能保證(早期成交量之量綱、補平盤零量列、股票股利記為分割等，見各市場套件之說明)。
- 只提供日線(`interval=1d`)。
- 兩個以上之行程，或同一行程之兩個以上執行緒(`worker_threads`)並行請求時，頻率節制與停抓各自獨立；行程重啟後不保留停抓。

## Breaking changes

### 晚於 1.0.29 之版本

請求與定時同步改用 `w-dwdata-source`。有效之輸入與合於格式之回應，日線、事件與存檔之內容不變。

- **停抓於同一行程內跨呼叫生效**：改前，429 或 403 用盡重試、429 之 `Retry-After` 過長後，只有該次呼叫停止，下一呼叫照送。改後，`Retry-After` 所示之時間(無則 10 分鐘，至多 24 小時)內，同一主機之其後呼叫不送出而視為請求失敗(剩餘時間不超過 `timeRetryMax` 者等待後送出)，見〈Retry and rate limit〉。怎麼改：見 `halted` 為 `true` 即停止批次者不受影響；要在停抓期間取得資料者，於期滿後再呼叫。
- **HTTP 503 之 `Retry-After`**：改前不讀，依退避等待。改後與 429 同，不超過 `timeRetryMax` 者改等其值，超過者不再重試。怎麼改：要縮短等待者調低 `opt.timeRetryMax`。
- **不向他源送出請求**：改前跟隨轉址至他源後才捨棄其回應；同源至多 20 次。改後不跟隨至他源，同源至多 5 次。兩者皆判為 `invalidResponse`，`httpStatus` 改為該 3xx(原為他源回應之狀態，或 `null`)；`Location` 無法解析者亦同(原為 `network`)。怎麼改：`endpoint` 為會轉址至他源之鏡像者，改給轉址後之網址。
- **回應本體上限 64 MiB**：改前不設上限。改後超過者為 `kind: 'tooLarge'`，不重試。怎麼改：日線之回應遠小於此；自設之鏡像回應過大者，縮短期間。
- **請求間隔以主機為單位**：改前，同一執行緒內全部請求共用一個間隔。改後，不同主機互不等待；對同一主機，前後兩次之 `timeInterval` 不同者取較大者，且另一呼叫正依 `Retry-After` 等待時亦等待。同一行程內另有舊版之本套件者，兩版之節制互不相通。怎麼改：自設多個 `endpoint` 主機而須合計限速者，自行錯開。
- **`syncData` 之 `stop()` 與 `run()`**：改前，`run()` 之後隨即 `stop()`，或於 `syncRun` 之回調內 `stop()`，首輪仍執行；進行中 `stop()` 者仍送出該輪之 `syncDone`；前一輪未結束時 `stop()` 再 `run()`，要到下一個間隔才執行。改後依序為：不執行；該輪照常完成但不再送出事件；前一輪結束後立即執行。怎麼改：以 `syncDone` 判斷停止後之最後一輪是否完成者，改為等 `syncDone` 之後才 `stop()`。
- **`opt.onTrace` 之事件**：新增 `wait`、`halt` 與 `syncSkip`。怎麼改：依 `type` 處理者略過未列之型別即可。
- **`opt.fdData` 含不成對之代理碼元者拒收**(`saveData`、`syncData`)：改前照收，而檔案寫到名稱不同之資料夾。改後於連網與建夾之前即拒 `invalid opt.fdData: must not contain a lone surrogate`。怎麼改：給完整之字元。

下列不須改動呼叫端：`Retry-After` 另認 rfc850 與 asctime 兩種 HTTP 日期，星期名須為真實之縮寫，位數過多之秒數略去；`opt.retryTimes` 超過 2147483647 者以 2147483647 計。

### 晚於 1.0.28 之版本

下列為修正，不須改動呼叫端：請求被轉址至不同來源時，不再等待該回應之本體取消完成(改前，取消遲未完成者使該請求一直等待，`opt.timeRequest` 之逾時亦解不開)。

### 晚於 1.0.27 之版本

- **除權息與分割事件之 `date` 給了而非有效時刻者，略過該筆**：改前，`date` 為字串等非數字值而事件之鍵為十進位整數字串時，改以鍵之時刻列入。`date` 未給或為 `null` 者照舊取鍵。

### 晚於 1.0.26 之版本

- **以當地午夜為時間戳之標的(外匯、期貨等)，日期更正**：改前，全部日期以請求當下之單一偏移換算，於非日光節約期間查詢時，日光節約期間之日線與事件少一天(週一成為週日)，期間兩端亦可能多出或缺少一列。改後依交易所之時區名逐筆換算。股票與指數等以開盤時刻為時間戳者不受影響。怎麼改：程式不須改動；此前於非日光節約期間(北半球為冬季)下載而存檔者，日光節約期間之日期須重新下載(`saveData` 重跑即整檔覆寫)；自行補正日期者移除該補正。
- **還原收盤陣列為空或長度與 `timestamp` 不符時，日線照留**：改前，缺值之日剔除，空陣列者整段成為無資料(`[]`、`saveData` 為 `'nodata'`)。改後視為來源沒有還原收盤，`AdjClose` 與 `CloseAdj` 取 `Close`。怎麼改：不須改動；要分辨者可比對 `AdjClose` 與 `Close` 是否全部相同。
- **`opt.fdData` 於 Windows 另拒收保留裝置名與尾端為點或空白之段**(`saveData`、`syncData`)：改前下載 1 次後才以 `saveError` 失敗；改後於連網與建夾之前即拒，訊息為 `invalid opt.fdData: must not contain a name that is reserved on Windows or ends with a dot or space`。怎麼改：改用其他名稱。
- **`normalizeSymbol` 所拋之值，是否為 `Error` 改依 wsemi `isErr` 判定**(以 `createDwdata` 自建市場者)：改前，未繼承 `Error` 而具字串 `message` 與 `name` 之類別實例，以及他 realm 之 `Error` 子類另定 `Symbol.toStringTag` 者，改拋固定訊息；標籤為 `Error` 之一般物件則原樣拋出。改後前兩者原樣拋出，後者改拋 `invalid symbol: must be a valid symbol`。怎麼改：拋出 `Error` 或其子類者不受影響；其餘請改拋 `Error`。
- **console 之輸出**：`invalid response for symbol[..]` 改為只在 `opt.useShowLog` 為 `true` 時印出(改前恆印出)；寫檔失敗之訊息於路徑之後加上 `code[..]`。怎麼改：以輸出文字判斷結果者，改用回傳值(`downloadData` 為 `undefined`、`saveData` 之 `status` 與 `kind`)。

下列不須改動呼叫端：`optKeys` 含 `debug` 或 `funLog` 時，兩者之讀取次序與次數同未列入者；`opt.onTrace` 給了而非函數，於 `opt.debug` 為 `true` 時另警告。

### 晚於 1.0.25 之版本

- **純空白之 `name`、`opt.fdData` 改為拒收**(`saveData`、`syncData`)：改前，`fdData` 或其任一段為全形空白、不換行空白者，檔案存入名稱為空白之資料夾，`name` 亦同；為半形空白者則下載後才以 `saveError` 失敗。改後於連網與建夾之前即拒，訊息為 `invalid opt.fdData: must be a non-blank string`、`invalid opt.fdData: must not contain a blank path segment`、`invalid name: must be a non-blank string`(`name` 為半形空白者原即拒收，只有訊息改變)。怎麼改：給非空白之名稱；已存於空白名稱之資料夾者，先將該資料夾改名，再以新名稱呼叫。
- **於 `syncDone` 之回調內呼叫 `run()` 即立即執行新一輪**(`syncData`)：改前只重新起算間隔，該次不執行。怎麼改：下一輪本就依 `timeSyncInterval` 自動執行，不需要立即再執行者移除該呼叫；每次 `syncDone` 皆呼叫 `run()` 者會不停執行，須自設條件。
- **`normalizeSymbol` 所拋之他 realm 之 `Error` 改為原樣拋出**(以 `createDwdata` 自建市場者)：改前改拋 `invalid symbol: must be a valid symbol`。怎麼改：比對該訊息者改比對 `normalizeSymbol` 自拋之訊息。
- **來源之事件缺 `date` 而其鍵非十進位整數字串者略過**：改前以 `Number()` 轉換其鍵，空字串之鍵成為 `1970-01-01` 之事件。怎麼改：不須改動；期間含 1970-01-01 之既有檔重新下載即更正。

下列不須改動呼叫端：`normalizeSymbol` 誤回傳被拒之 Promise 時，不再另成為未處理之拒絕；`timeRetry` 為 0 時，不論重試次數，退避之等待皆為 0(原於次數極多時為 `NaN`；429 附 `Retry-After` 者仍依其秒數等待，`retry` 事件之 `ms` 為該值)；`opt.funLog` 於 `opt.debug` 非 `true` 時不再讀取。

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-dwdata-yahoo/global.html).
