import path from 'path'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import isErr from 'wsemi/src/isErr.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import pm2resolve from 'wsemi/src/pm2resolve.mjs'
import { checkName, checkTimes } from 'w-dwdata-source/src/WDwdataSource.mjs'
import { makeView } from './opts.mjs'
import { toYahooSymbol } from './yahooSymbol.mjs'
import { fileNameOf } from './checkPaths.mjs'
import { DOWNLOAD_KEYS, readDownloadStrict, readDownloadRun, downloadDataDetail } from './downloadData.mjs'
import { SAVE_KEYS, readSaveStrict, saveWithSettings } from './saveData.mjs'
import { SYNC_KEYS, readSyncInterval, makeSync } from './syncData.mjs'


let MSG_MARKET = 'invalid market: must be a readable object'


//RE_PKG, 市場描述之pkg(警告訊息之前綴, 加函數名後不逾wsemi之getOptReader之64字元截斷)
let RE_PKG = /^[a-z0-9][a-z0-9-]{0,48}$/


/**
 * 檢測市場描述並取其快照(內部使用；工廠同步拋錯)。market須為一般物件(wsemi之isPlainObj：原型為Object.prototype或null，含他realm之原生Object原型；判型即拋錯之已撤銷之Proxy亦拒)，pkg、optKeys、normalizeSymbol各為自有之資料屬性(不讀繼承鍵；讀取拋錯、存取器、已撤銷之Proxy皆拋'invalid market: must be a readable object')，各讀一次後凍結。
 * pkg須為/^[a-z0-9][a-z0-9-]{0,48}$/；optKeys(可省略，即[])須為非空字串之陣列(讀一次之副本)；normalizeSymbol須為函數。
 *
 * @function checkMarket
 * @param {*} market - 市場描述
 * @returns {Object} 回傳凍結之物件 { pkg, optKeys, normalizeSymbol }
 */
let checkMarket = (market) => {
    if (!isPlainObj(market)) {
        throw new Error(MSG_MARKET)
    }
    let own = (k) => {
        let d = null
        try {
            d = Object.getOwnPropertyDescriptor(market, k)
        }
        catch (err) {
            throw new Error(MSG_MARKET)
        }
        if (d === undefined) {
            return undefined
        }
        if (!Object.prototype.hasOwnProperty.call(d, 'value')) {
            throw new Error(MSG_MARKET) //存取器
        }
        return d.value
    }
    let pkg = own('pkg')
    let optKeys = own('optKeys')
    let normalizeSymbol = own('normalizeSymbol')
    if (typeof pkg !== 'string' || !RE_PKG.test(pkg)) {
        throw new Error('invalid market.pkg: must be a lowercase package name of at most 49 characters')
    }
    let keys = []
    if (optKeys !== undefined) {
        keys = null
        try {
            if (Array.isArray(optKeys)) {
                keys = Array.from(optKeys)
            }
        }
        catch (err) {
            keys = null
        }
        if (keys === null || !keys.every((k) => typeof k === 'string' && k !== '')) {
            throw new Error('invalid market.optKeys: must be an array of non-empty strings')
        }
    }
    if (typeof normalizeSymbol !== 'function') {
        throw new Error('invalid market.normalizeSymbol: must be a function')
    }
    return Object.freeze({ pkg, optKeys: Object.freeze(keys), normalizeSymbol })
}


/**
 * 以市場描述之normalizeSymbol轉換代號並另驗其回傳(內部使用)：normalizeSymbol不帶接收者同步呼叫；拋Error者原樣拋出(其訊息由市場描述負責，固定且不帶值；判定為wsemi之isErr，含他realm之Error與具字串message與name之類別實例)，拋其他值(含判定不出者)者改拋'invalid symbol: must be a valid symbol'；回傳須為原始字串且合通用之Yahoo代號規則並已大寫(冪等)，否則拋'invalid market.normalizeSymbol: must return a normalized Yahoo symbol'(誤回傳Promise者亦同，其拒絕標記為已處理)。
 *
 * @function normalizeCode
 * @param {Object} m - checkMarket之回傳
 * @param {*} symbol - 代號
 * @param {Object} view - makeView之回傳
 * @returns {String} 回傳資料來源所用之代號
 */
let normalizeCode = (m, symbol, view) => {
    let f = m.normalizeSymbol
    let r = null
    try {
        r = f(symbol, view)
    }
    catch (err) {
        if (isErr(err)) {
            throw err
        }
        throw new Error('invalid symbol: must be a valid symbol')
    }
    if (typeof r !== 'string' || toYahooSymbol(r) !== r) {
        pm2resolve(() => r)() //誤寫成async者回傳之Promise: 其拒絕標記為已處理, 不使行程因未處理之拒絕而結束
        throw new Error('invalid market.normalizeSymbol: must return a normalized Yahoo symbol')
    }
    return r
}


//RESERVED_KEYS, 由getOptReader自行讀取之鍵(debug於各鍵之後, funLog只於debug為true時)
let RESERVED_KEYS = ['debug', 'funLog']


//keysOf, 快照之鍵: 該入口所讀之核心鍵加市場專屬之鍵; 市場之optKeys含保留鍵者於此濾除(預讀會使funLog於debug非true時亦被讀, 且早於其他鍵)
let keysOf = (m, base) => {
    return [...new Set([...base, ...m.optKeys])].filter((k) => !RESERVED_KEYS.includes(k))
}


//readerOf, 入口之讀取函數(wsemi之getOptReader; keys之各鍵於入口預讀為快照)
let readerOf = (m, fn, opt, base) => {
    return getOptReader(`${m.pkg} ${fn}`, opt, { keys: keysOf(m, base) })
}


//codeOf, 經市場描述轉換代號(normalizeSymbol經視圖讀同一個讀取函數)
let codeOf = (m, symbol, rd) => {
    return normalizeCode(m, symbol, makeView(rd, m.optKeys))
}


/**
 * getCode之檢測與轉換(內部使用)：代號(含市場專屬之鍵)。核心無嚴格鍵，故opt非一般物件或不可讀時依V4丙視為未給(不拒)；市場描述以view.strict讀其專屬鍵時，即經rd.strict拒'invalid opt: must be a readable object'。
 *
 * @function readCode
 * @param {Object} m - checkMarket之回傳
 * @param {*} symbol - 代號
 * @param {*} opt - 呼叫端之opt
 * @returns {String} 回傳資料來源所用之代號
 */
let readCode = (m, symbol, opt) => {
    let rd = readerOf(m, 'getCode', opt, [])
    return codeOf(m, symbol, rd)
}


/**
 * downloadData之檢測與快照(內部使用；無效即拋)：opt本身(非一般物件或不可讀即拒) → 代號(含市場專屬之鍵) → timeStart、timeEnd → 嚴格鍵(endpoint、useEvents、useOpenBar) → 執行參數。
 *
 * @function readDownload
 * @param {Object} m - checkMarket之回傳
 * @param {*} symbol - 代號
 * @param {*} timeStart - 起日
 * @param {*} timeEnd - 迄日
 * @param {*} opt - 呼叫端之opt
 * @returns {Object} 回傳凍結之設定 { code, timeStart, timeEnd, endpoint, useEvents, useOpenBar, userAgent, useShowLog, fo, onTrace }
 */
let readDownload = (m, symbol, timeStart, timeEnd, opt) => {
    let rd = readerOf(m, 'downloadData', opt, DOWNLOAD_KEYS).assertOpt()
    let code = codeOf(m, symbol, rd)
    checkTimes(timeStart, timeEnd)
    let st = readDownloadStrict(rd)
    let run = readDownloadRun(rd)
    return Object.freeze({ code, timeStart, timeEnd, ...st, ...run })
}


/**
 * saveData與syncData之檢測與快照(內部使用；無效即拋)：opt本身(非一般物件或不可讀即拒) → name → 代號(含市場專屬之鍵) → 嚴格鍵(endpoint、useEvents、useOpenBar、dayStart、fdData) → 執行參數(syncData另有timeSyncInterval)；檔案之路徑於此時即轉為絕對路徑。
 *
 * @function readSave
 * @param {Object} m - checkMarket之回傳
 * @param {String} fn - 'saveData'或'syncData'
 * @param {*} name - 資料夾名
 * @param {*} symbol - 代號
 * @param {*} opt - 呼叫端之opt
 * @returns {Object} 回傳凍結之設定 { name, code, endpoint, useEvents, useOpenBar, dayStart, fp, userAgent, useShowLog, fo, onTrace, timeSyncInterval }
 */
let readSave = (m, fn, name, symbol, opt) => {
    let rd = readerOf(m, fn, opt, fn === 'syncData' ? SYNC_KEYS : SAVE_KEYS).assertOpt()
    checkName(name)
    let code = codeOf(m, symbol, rd)
    let st = readDownloadStrict(rd)
    let ss = readSaveStrict(rd)
    let run = readDownloadRun(rd)
    let fp = path.resolve(ss.fdData, name, fileNameOf(code))
    let s = { name, code, ...st, dayStart: ss.dayStart, fp, ...run }
    if (fn === 'syncData') {
        s.timeSyncInterval = readSyncInterval(rd)
    }
    return Object.freeze(s)
}


/**
 * 依市場描述建立下載、存檔、同步與取代號之函數(工廠；市場描述無效時同步拋錯)。
 * 市場描述 market 為 { pkg, optKeys, normalizeSymbol }：pkg為套件名(警告訊息之前綴)；optKeys為市場專屬之opt鍵名陣列(可省略；'debug'與'funLog'為保留鍵，列入者仍依其原本之讀取時機)；normalizeSymbol(symbol, view)把使用者給之代號轉為資料來源所用之代號(格式不合時自拋Error，訊息固定且不帶值)，view.rd與view.strict讀同一份opt之快照(只能讀optKeys所列之鍵)。核心另驗其回傳須合通用之Yahoo代號規則且已大寫。
 * opt(V4丙)：undefined與null視為未給；opt以wsemi之getOptReader讀取(只讀一般物件之自有屬性，用到之各鍵於入口各讀一次存為快照，之後只讀快照)。downloadData、saveData、syncData有決定下載來源、資料口徑或寫入目標之嚴格鍵，於最前拒非一般物件或不可讀之opt(拋或reject'invalid opt: must be a readable object')；getCode之核心無嚴格鍵，此時視為未給(市場描述以view.strict讀其專屬鍵者亦拒)。
 *
 * @function createDwdata
 * @param {Object} market - 市場描述
 * @returns {Object} 回傳物件 { downloadData, saveData, syncData, getCode }
 * @example
 *
 * import createDwdata from 'w-dwdata-yahoo/src/createDwdata.mjs'
 *
 * let market = {
 *     pkg: 'my-market',
 *     optKeys: [],
 *     normalizeSymbol: (symbol) => {
 *         if (typeof symbol !== 'string' || !/^[A-Za-z]{1,5}$/.test(symbol)) {
 *             throw new Error('invalid symbol: must be a ticker like \'AAPL\'')
 *         }
 *         return symbol.toUpperCase()
 *     },
 * }
 * let { downloadData, saveData, syncData, getCode } = createDwdata(market)
 * console.log(getCode('aapl'))
 * // => 'AAPL'
 *
 */
let createDwdata = (market) => {
    let m = checkMarket(market)

    /**
     * 取得資料來源所用之代號(不連網)。代號之格式依市場描述；格式不合即拋錯(訊息不帶輸入值)。
     *
     * @function getCode
     * @param {String} symbol - 代號
     * @param {Object} [opt={}] - 設定參數(市場專屬之選項，見各市場套件)
     * @returns {String} 回傳資料來源所用之代號
     */
    let getCode = (symbol, opt) => {
        return readCode(m, symbol, opt)
    }

    /**
     * 下載指定代號於指定期間(含兩端)之日線，並依除權息與分割還原價格。
     * 資料來源為公開之圖表介面(非官方介面，無服務保證，格式與可用性可能不預告改變)，只送出代號與期間，不需金鑰；以Node內建之fetch請求。
     * 各列之日期為交易所當地之交易日(依來源所附之時區名逐筆換算，含日光節約)。價格之意義：Open、High、Low、Close為已依分割調整(未依除權息調整)之價格，AdjClose為再依除權息調整之收盤，OpenAdj、HighAdj、LowAdj、CloseAdj為各價乘以(AdjClose/Close)之還原價(CloseAdj恆等於AdjClose)。還原價會隨日後之除權息回溯改變，詳見README。
     * 清理規則：開高低收或還原收盤有缺或非正之日剔除；同一交易日有多筆時留最後一筆；日期嚴格遞增；尚未收盤之當日列預設剔除(opt.useOpenBar為true時保留)。
     * 請求失敗時重試(預設3次，間隔1、3、9秒)：連線錯誤、逾時、HTTP 5xx、429(429與503有Retry-After且不超過opt.timeRetryMax時依之)、403、HTTP 2xx而回應不合格式、不跟隨之轉址(至不同源之網址，或同源而超過5次)；400與其餘4xx、本體超過64 MiB者不重試。對同一主機任兩次請求之送出於同一行程之同一執行緒內至少相隔opt.timeInterval毫秒(預設700；worker_threads之各執行緒各自節制)。
     * 停抓：429或403用盡重試，或429之Retry-After超過opt.timeRetryMax時，於Retry-After所示之時間(無則10分鐘，至多24小時)內停抓同一主機，同一行程內其後之各呼叫(不限代號)皆受限：剩餘時間不超過其opt.timeRetryMax者等待後送出，超過者不送出而以請求失敗回報(kind為'rateLimited')。
     * 回傳：成功時為日線陣列(期間內無交易日、代號無資料、期間在未來等無資料者為空陣列[])；請求失敗(重試後仍失敗、回應不合格式、參數被來源拒絕)時為undefined(並以console.log印出原因)；opt本身、必須參數(代號、timeStart、timeEnd)或下載來源與決定資料口徑之選項無效時reject(先於任何連網，訊息不帶輸入值)。
     *
     * @async
     * @function downloadData
     * @param {String} symbol - 代號(格式依市場，見getCode)
     * @param {String} timeStart - 起日(含)，格式為'YYYY-MM-DD'，以交易所當地之日期比較；早於1900-01-01者視同1900-01-01
     * @param {String} timeEnd - 迄日(含)，格式為'YYYY-MM-DD'，不得早於timeStart
     * @param {Object} [opt={}] - 可選參數設定，須為一般物件(undefined與null視為未給)
     * @param {Boolean} [opt.useEvents=false] - 是否一併回傳除權息與分割事件，true時回傳 { rows, dividends, splits }(無資料時各為空陣列)而非陣列；給了而非布林即拒
     * @param {Boolean} [opt.useOpenBar=false] - 是否保留尚未收盤之當日列(其價量於盤中仍會變動)；給了而非布林即拒
     * @param {String} [opt.endpoint='https://query1.finance.yahoo.com/v8/finance/chart/'] - 圖表介面之網址(含到chart/，供測試或鏡像)；給了而非http或https網址、含帳密、'?'、'#'、空白、控制字元或反斜線即拒；使用之值為解析後之來源加路徑(補結尾之'/')
     * @param {String} [opt.userAgent='Mozilla/5.0'] - 請求之User-Agent(1~256個可見之ASCII字元與空白，首尾非空白)；無效改用預設
     * @param {Integer} [opt.retryTimes=3] - 請求失敗後之重試次數(非負整數，上限4294967295)，0代表不重試
     * @param {Integer} [opt.timeRetry=1000] - 第i次重試前等待timeRetry*3^(i-1)毫秒(非負整數，上限2147483647)，每次等待不超過timeRetryMax；429或503附Retry-After者改等其秒數(timeRetry為0時亦同)
     * @param {Integer} [opt.timeRetryMax=60000] - 每次等待之上限毫秒數(非負整數，上限2147483647)，429或503之Retry-After超過此值時不再重試(429者另停抓)；停抓之剩餘時間不超過此值時等待
     * @param {Integer} [opt.timeRequest=30000] - 單一請求之逾時毫秒數(1~300000，自送出至收完回應)
     * @param {Integer} [opt.timeInterval=700] - 對同一主機任兩次請求送出之最短間隔毫秒數(非負整數，上限2147483647)，0代表不節制；前後兩次之值不同者取較大者
     * @param {Boolean} [opt.useShowLog=false] - 是否顯示重試、回應不合格式與結果之log(請求失敗與寫檔失敗之訊息恆印出)
     * @param {Function} [opt.onTrace=null] - 請求過程之觀察回調 (e)=>{}，e為凍結之事件物件 { type, ... }，type為'wait'(開始等待節制或停抓)、'gate'(等待結束)、'attempt'、'result'、'retry'、'halt'(開始停抓)、'done'，供測試與診斷，拋錯忽略
     * 執行參數(userAgent、useShowLog、onTrace與重試逾時之選項)：undefined與null視為未給(用預設)，給了而無效(非整數、Infinity、'0x10'、負數、超出範圍、讀取拋錯等)改用預設，不拋錯；整數類接受數字字串並轉為數值(如'3'即3)；opt.debug為true時另警告(不含輸入值)。
     * 另依市場有其他選項，見各市場套件之README。
     * @returns {Promise} 回傳Promise，resolve回傳日線陣列(或useEvents為true時之物件)，請求失敗時為undefined
     */
    let downloadData = async (symbol, timeStart, timeEnd, opt) => {
        let s = readDownload(m, symbol, timeStart, timeEnd, opt)
        let d = await downloadDataDetail(s)
        return d.result
    }

    /**
     * 下載指定代號自起日至今之全部日線，並整檔覆寫存為一個JSON檔：<opt.fdData>/<name>/<檔名>，檔名為'<代號>.json'(代號為資料來源所用之代號，見getCode)；代號之第一段為Windows保留裝置名者(如'CON'、'CON.DE')加前綴'_'(如'_CON.json')，回傳之fp為實際之路徑。
     * 每次呼叫皆重新下載自opt.dayStart至今之全部日線再以暫存檔加改名之方式整檔覆寫(原子寫入，中途中止時仍為原內容或完整新內容)，不追加、不續傳：還原價(AdjClose與各Adj欄)隨每次新的除權息而回溯改變(其前之全部日期之值皆變)，追加會使同一檔內混存不同口徑之還原價；重跑不會有重複列。
     * 只有下載成功且有日線時才寫檔：無資料(代號無資料、期間無交易日)不寫檔、不覆蓋既有檔；請求失敗不寫檔、不覆蓋既有檔。opt本身、必須參數(name、symbol)與下載來源、決定資料口徑、寫入目標之選項無效即reject(先於任何連網、建夾、寫檔)；寫檔失敗以console.log印出檔案路徑與原因之代碼而不拋(status為'failed'、kind為'saveError')。
     * 檔案內容為JSON：{ v, code, currency, exchangeTimezoneName, gmtoffset, dayStart, dayEnd, fetchedAt, rows, dividends, splits }；rows為日線(同downloadData)，dividends與splits為期間內之除權息與分割事件；dayEnd為本次請求之迄日(UTC之明日，涵蓋當地之今日)，fetchedAt為ISO時刻(本次請求之時刻)。
     *
     * @async
     * @function saveData
     * @param {String} name - 資料名稱分類(資料夾名)，須可作為單一資料夾名稱(wsemi之chkPath之segment規則，即isFileName之Windows嚴格規則：非空、不含NUL、路徑分隔字元、冒號與Windows不允許之字元，不為'.'與'..'，不為保留裝置名如CON、NUL，尾端不為點或空白；另不為純空白，含全形空白)，例如 'sp100'；無效即拒(訊息同chkPath)
     * @param {String} symbol - 代號(格式依市場，見getCode)
     * @param {Object} [opt={}] - 可選設定參數，須為一般物件(undefined與null視為未給)
     * @param {String} [opt.dayStart='1900-01-01'] - 起日，格式為'YYYY-MM-DD'；給了而無效即拒；預設即來源可回應之最早日(下載全部歷史)
     * @param {String} [opt.fdData='./data'] - 儲存之根資料夾路徑(非空字串、不含NUL與不成對之代理碼元、路徑本身與其任一段不為純空白；於Windows另不收任一段為不含副檔名之保留裝置名或尾端為點或半形空白者；判定同wsemi之chkPath之nonBlank、winName與wellFormed)；給了而無效即拒(不改用預設)；於呼叫時即轉為絕對路徑
     * 其餘選項同downloadData(endpoint、useOpenBar、userAgent、retryTimes、timeRetry、timeRetryMax、timeRequest、timeInterval、useShowLog、onTrace；useEvents不影響存檔，檔案恆含事件)，另依市場有其他選項。
     * @returns {Promise} 回傳Promise，resolve回傳物件 { status, kind, httpStatus, attempts, halted, code, fp, n, first, last, nDividends, nSplits }：status為'saved'(已寫檔)、'nodata'(無資料，未寫檔)或'failed'(請求或寫檔失敗，未寫檔或寫檔失敗)；kind見requestChart(另有'saveError')；halted為true時批次呼叫者應停止後續請求(429或403用盡重試、429之Retry-After超過timeRetryMax，或於停抓期間而未送出；未送出者httpStatus為null、attempts為0)；fp為檔案之絕對路徑；n為日線列數，first與last為首末列之日期'YYYY-MM-DD'(無則為null)，nDividends與nSplits為事件筆數；參數無效時reject
     */
    let saveData = async (name, symbol, opt) => {
        let s = readSave(m, 'saveData', name, symbol, opt)
        return saveWithSettings(s)
    }

    /**
     * 建立一個定時同步資料的任務，定期下載並整檔覆寫指定代號之日線(同saveData；原因見saveData：還原價會回溯改變，故不追加)。
     * 可啟動與停止，適合作為長時間後台資料同步機制。參數於建立時即檢測(同saveData，無效同步拋錯，未啟動計時器)並存為快照(含絕對路徑)，其後每輪以同一快照執行，建立後改動opt或工作目錄不影響。
     * 某輪尚未結束時，到點之下一輪略過(不重入)。每輪之請求失敗只印出，不中斷任務，下一輪再試；某輪之結果為halted時，下一輪仍會再試(停抓期滿前不送出，見downloadData)。
     * stop()於run()之後隨即呼叫，或於'syncRun'之回調內呼叫者，該輪不執行(不送請求)；某輪進行中呼叫者，該輪照常完成並存檔，但其後不再送出觀察事件。該輪結束前再呼叫run()者，於其結束後立即執行新一輪(不並行)。於'syncDone'之回調內呼叫run()即立即執行新一輪。
     *
     * @function syncData
     * @param {String} name - 資料名稱分類(資料夾名)，同saveData
     * @param {String} symbol - 代號(格式依市場，見getCode)
     * @param {Object} [opt={}] - 可選設定參數，同saveData，另有
     * @param {Integer} [opt.timeSyncInterval=21600000] - 同步間隔毫秒數(正整數，上限2147483647)，預設6小時，無效改用預設
     * @param {Function} [opt.onTrace=null] - 觀察回調 (e)=>{}，e為凍結之事件物件，供測試以事件同步，拋錯忽略；type為'syncRun'(某輪開始，含n)、'syncDone'(某輪結束，含n、status、kind；某輪拋錯時status為'error'、kind為空字串)、'syncSkip'(到點或呼叫run()時某輪尚未結束而略過，n為該輪之序號)；另會收到各輪請求過程之事件(見downloadData)；stop()之後不再送出
     * @returns {Object} 返回一個控制物件 { run, stop }：run啟動同步任務(立即執行一輪，其後每timeSyncInterval毫秒一輪；某輪尚未結束時只重新起算間隔而不另執行)，stop停止同步任務
     */
    let syncData = (name, symbol, opt) => {
        let s = readSave(m, 'syncData', name, symbol, opt)
        return makeSync(s)
    }

    return {
        downloadData,
        saveData,
        syncData,
        getCode,
    }
}


export { checkMarket, normalizeCode, readCode, readDownload, readSave, createDwdata }
export default createDwdata
