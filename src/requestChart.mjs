import get from 'lodash-es/get.js'
import isarr from 'wsemi/src/isarr.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import getTrace from 'wsemi/src/getTrace.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { createRequester } from 'w-dwdata-source/src/WDwdataSource.mjs'
import runtime from './runtime.mjs'


//requestChart, 圖表介面之請求: 傳輸、逾時、重試與等待、Retry-After、節制、停抓與本體上限皆由w-dwdata-source之createRequester處理; 本檔只提供請求之選項、回應之分類(classifyStatus、classify)與結果之對映


//USER_AGENT, 預設之User-Agent
let USER_AGENT = 'Mozilla/5.0'


//FETCH_OPTS, 請求之選項: [名稱, 預設, iseint之範圍, 種類描述]; 計時毫秒用'timer'(上限2147483647, 超過時setTimeout會改以1毫秒觸發), 次數用'count'
let FETCH_OPTS = [
    ['retryTimes', 3, { use: 'count' }, 'a non-negative integer'],
    ['timeRetry', 1000, { use: 'timer' }, 'a non-negative integer'],
    ['timeRetryMax', 60 * 1000, { use: 'timer' }, 'a non-negative integer'],
    ['timeRequest', 30 * 1000, { use: 'timer', min: 1, max: 300000 }, 'a positive integer of at most 300000'],
    ['timeInterval', 700, { use: 'timer' }, 'a non-negative integer'],
]
let FETCH_KEYS = FETCH_OPTS.map((v) => v[0])


//RETRY_TIMES_MAX, 底層所收之重試次數之上限: opt.retryTimes之上限(4294967295)較大, 超過者夾至此值(底層對超出範圍之設定會拋錯)
let RETRY_TIMES_MAX = 2147483647


//INFLIGHT, 同一主機在途之請求數上限(底層所收之最大值): 本套件只限送出之間隔, 不限並行
let INFLIGHT = 1000


//REDIRECTS, 帶Location時表示轉址之狀態: 底層跟隨同源者, 其餘(不同源、次數過多、網址無法解析)原樣交回而由本檔分類
let REDIRECTS = [301, 302, 303, 307, 308]


//KINDS, 底層之分類名 → 本套件之分類名(未列者同名): 底層沒有'noData', 以'empty'表示; 2xx而不合格式者以'unknownFormat'表示而不用底層之'invalidResponse'(後者用盡重試即停抓同一主機, 一個代號之異常回應會擋住其他代號); 'notRequested'為停抓期間而未送出者
let KINDS = new Map([['empty', 'noData'], ['unknownFormat', 'invalidResponse'], ['notRequested', 'rateLimited']])
let kindOf = (k) => KINDS.get(k) || k


//isUserAgent, 可作為User-Agent標頭送出之值: 1~256個可見之ASCII字元與空白, 首尾非空白(含控制字元或非Latin-1者無法送出; 首尾空白會被修剪而使送出之值與檢測之值不同)
let isUserAgent = (v) => {
    return typeof v === 'string' && /^[\x21-\x7E](?:[\x20-\x7E]{0,254}[\x21-\x7E])?$/.test(v)
}


/**
 * 由讀取函數取得請求之選項(重試次數、重試間隔、等待上限、逾時、請求間隔；內部使用)。皆為執行參數，以wsemi之rd.int讀取：undefined與null視為未給，給了而無效(非整數、Infinity、'0x10'、負數、超出範圍、讀取拋錯等)者改用預設，不拋錯；整數類接受數字字串並轉為數值(如'3'即3；-0為0)，其後一律使用轉換值。
 *
 * @function readFetchOpts
 * @param {Function} rd - wsemi之getOptReader之回傳(入口之讀取函數)
 * @returns {Object} 回傳物件 { retryTimes, timeRetry, timeRetryMax, timeRequest, timeInterval }
 */
let readFetchOpts = (rd) => {
    let r = {}
    for (let [k, def, spec, desc] of FETCH_OPTS) {
        r[k] = rd.int(k, def, spec, desc)
    }
    return r
}


/**
 * 取得請求之選項(內部使用；供測試)：同readFetchOpts，自opt建立讀取函數(各鍵於呼叫時預讀；無嚴格鍵，故opt非一般物件或不可讀時依V4丙視為未給而全取預設)。
 *
 * @function getFetchOpts
 * @param {Object} [opt={}] - 設定參數
 * @param {Integer} [opt.retryTimes=3] - 請求失敗後之重試次數(非負整數，上限4294967295)，0代表不重試
 * @param {Integer} [opt.timeRetry=1000] - 第i次重試前等待timeRetry*3^(i-1)毫秒(預設1、3、9秒；非負整數，上限2147483647)，每次等待不超過timeRetryMax；429或503附Retry-After者改等其秒數(timeRetry為0時亦同)
 * @param {Integer} [opt.timeRetryMax=60000] - 每次等待之上限毫秒數(非負整數，上限2147483647)；429或503之Retry-After超過此值時不再重試，429者另標記halted
 * @param {Integer} [opt.timeRequest=30000] - 單一請求之逾時毫秒數(1~300000，自送出至收完回應)
 * @param {Integer} [opt.timeInterval=700] - 同一行程之同一執行緒內對同一主機任兩次請求(含重試)送出之最短間隔毫秒數(非負整數，上限2147483647)，0代表不節制
 * @returns {Object} 回傳物件 { retryTimes, timeRetry, timeRetryMax, timeRequest, timeInterval }
 */
let getFetchOpts = (opt = {}) => {
    return readFetchOpts(getOptReader('w-dwdata-yahoo getFetchOpts', opt, { keys: FETCH_KEYS }))
}


//chartOf, 回應本體(位元組)之chart: 以UTF-8解碼並去BOM, 不看Content-Type; 不是JSON或無chart者為undefined
let chartOf = (body) => {
    try {
        return get(JSON.parse(new TextDecoder().decode(body)), 'chart')
    }
    catch (err) {
        return undefined
    }
}


//errorOf, 來源之錯誤回應之code與description(非字串為null)
let errorOf = (chart) => {
    let str = (v) => (typeof v === 'string' ? v : null)
    return { code: str(get(chart, 'error.code')), description: str(get(chart, 'error.description')) }
}


//classify, HTTP 2xx之分類: 含chart.result[0]與其meta者為ok; chart.error之code為'Not Found'者為notFound; 其餘不合格式(例如代理或防火牆之HTML頁面), 重試
let classify = (body) => {
    let chart = chartOf(body)
    let result = get(chart, 'result')
    let r0 = isarr(result) ? result[0] : null
    if (isobj(r0) && isobj(r0.meta)) {
        return { kind: 'ok', result: r0 }
    }
    let { code } = errorOf(chart)
    if (code === 'Not Found') {
        return { kind: 'notFound', code }
    }
    return { kind: 'unknownFormat', code, retry: true }
}


//classifyStatus, 依HTTP狀態之分類, 附來源之錯誤代碼; 2xx回傳null(交classify)
let classifyStatus = (status, headers, body) => {
    if (status >= 200 && status < 300) {
        return null
    }
    if (REDIRECTS.includes(status) && headers.location) {
        return { kind: 'unknownFormat', retry: true }
    }
    let { code, description } = errorOf(chartOf(body))
    if (status === 429) {
        return { kind: 'rateLimited', code, retry: true }
    }
    if (status === 403) {
        return { kind: 'blocked', code, retry: true }
    }
    if (status === 404) {
        return { kind: 'notFound', code }
    }
    if (status === 400) {
        let noData = description !== null && description.startsWith('Data doesn\'t exist')
        return { kind: noData ? 'empty' : 'badRequest', code }
    }
    return { kind: 'httpError', code, retry: status >= 500 }
}


/**
 * 以重試取得一次圖表回應(內部使用)。
 * 送出前經節制(同一行程之同一執行緒內對同一主機任兩次送出至少相隔fo.timeInterval毫秒)；第i次重試前等待timeRetry*3^(i-1)毫秒(不超過timeRetryMax)，429或503附Retry-After者改等其值，超過timeRetryMax則不再重試。同源之轉址至多跟隨5次，不向他源送出。
 * 429或403用盡重試、或429之Retry-After超過上限時halted為true，並於Retry-After所示之時間(無則10分鐘，至多24小時)內停抓該主機：其間之呼叫(含他次呼叫)剩餘時間不超過timeRetryMax者等待，超過者不送出而回傳kind為'rateLimited'、halted為true、attempts不計未送出者(續送會延長封鎖)。
 * kind：'ok'(HTTP 2xx且回應含chart.result[0]與其meta)、'invalidResponse'(HTTP 2xx而回應不合格式，或不跟隨之轉址；重試)、'notFound'(404，或HTTP 2xx而chart.error之code為'Not Found'；無此代號，不重試)、'noData'(400而說明為'Data doesn't exist'；請求之期間無資料，例如全在未來，不重試)、'badRequest'(其餘400，不重試)、'rateLimited'(429，重試；或停抓期間而未送出)、'blocked'(403，重試)、'httpError'(其餘之HTTP狀態；5xx重試，其餘不重試)、'timeout'(逾時，重試)、'network'(連線錯誤等無回應，或本體中斷，重試；429與403之本體中斷者仍依狀態)、'tooLarge'(本體超過64 MiB，不重試)。
 *
 * @async
 * @function requestChart
 * @param {String} url - 完整之請求網址
 * @param {Object} fo - readFetchOpts之回傳
 * @param {Object} [hooks={}] - 設定
 * @param {String} [hooks.userAgent='Mozilla/5.0'] - 請求之User-Agent(須合isUserAgent)
 * @param {Function} [hooks.onTrace=null] - 觀察回調(同步呼叫，凍結物件，拋錯忽略)，事件：'wait'(含ms、reason，節制開始等待前)、'gate'(含ms，節制等待之總毫秒數)、'attempt'(含n)、'result'(含n、kind、httpStatus)、'retry'(含n、ms、kind，即將等待ms毫秒後重試)、'halt'(含kind、scope，開始停抓)、'done'(含kind、attempts)
 * @param {Function} [hooks.onInvalid=null] - 每次得到不合格式之回應(kind為'invalidResponse')時呼叫，() => {}
 * @param {Function} [hooks.log=null] - 重試訊息之輸出，(msg) => {}
 * @returns {Promise} resolve回傳 { kind, httpStatus, code, attempts, halted, data }，code為來源錯誤回應之code字串或錯誤碼(無則null)，data於kind為'ok'時為chart.result[0]，否則為null
 */
let requestChart = async (url, fo, { userAgent = USER_AGENT, onTrace = null, onInvalid = null, log = null } = {}) => {
    let trace = getTrace({ onTrace })
    let rq = createRequester({
        source: 'w-dwdata-yahoo',
        timers: runtime.timers,
        userAgent,
        timeRequest: fo.timeRequest,
        redirect: 'sameOrigin',
        classifyStatus,
        retry: { retryTimes: Math.min(fo.retryTimes, RETRY_TIMES_MAX), timeRetry: fo.timeRetry, timeRetryMax: fo.timeRetryMax },
        timeRequestGap: fo.timeInterval,
        inflight: INFLIGHT,
        onTrace: ({ type, ...info }) => {
            if (type === 'gate' && info.ms < 1) {
                return //未曾等待者: 底層於真時鐘下仍以取得許可之耗時(不足1毫秒)通知
            }
            if (info.kind !== undefined) {
                info.kind = kindOf(info.kind)
            }
            if (trace) {
                trace(type, info)
            }
            if (onInvalid && type === 'result' && info.kind === 'invalidResponse') {
                onInvalid()
            }
        },
        log: log && ((msg) => log(msg.replace(/kind\[(\w+)\]/, (m, k) => `kind[${kindOf(k)}]`))),
    })
    let r = await rq.fetch({ url, headers: { Accept: 'application/json' } }, classify)
    let sent = r.kind !== 'notRequested' //停抓期間而未送出者: 前一次嘗試之狀態與代碼不代表本次之結果
    return {
        kind: kindOf(r.kind),
        httpStatus: sent ? r.httpStatus : null,
        code: sent ? r.code : null,
        attempts: r.attempts,
        halted: r.halted,
        data: r.result,
    }
}


export { USER_AGENT, FETCH_KEYS, isUserAgent, readFetchOpts, getFetchOpts, requestChart }
export default requestChart
