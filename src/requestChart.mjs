import get from 'lodash-es/get.js'
import isarr from 'wsemi/src/isarr.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import istime from 'wsemi/src/istime.mjs'
import getTrace from 'wsemi/src/getTrace.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import pm2resolve from 'wsemi/src/pm2resolve.mjs'
import timers from './timers.mjs'


//USER_AGENT, 預設之User-Agent
let USER_AGENT = 'Mozilla/5.0'


//FETCH_OPTS, 請求之選項: [名稱, 預設, iseint之範圍, 種類描述]; 計時毫秒用'timer'(上限2147483647, 超過時setTimeout會改以1毫秒觸發), 次數用'count'; timeRequest之上限300000同Node內建fetch之標頭與本體之預設逾時(300秒)
let FETCH_OPTS = [
    ['retryTimes', 3, { use: 'count' }, 'a non-negative integer'],
    ['timeRetry', 1000, { use: 'timer' }, 'a non-negative integer'],
    ['timeRetryMax', 60 * 1000, { use: 'timer' }, 'a non-negative integer'],
    ['timeRequest', 30 * 1000, { use: 'timer', min: 1, max: 300000 }, 'a positive integer of at most 300000'],
    ['timeInterval', 700, { use: 'timer' }, 'a non-negative integer'],
]
let FETCH_KEYS = FETCH_OPTS.map((v) => v[0])


//TIMEOUT_CODES, 視為逾時之錯誤碼(單一常數; 取自err.cause.code, 其次err.code): 套件之計時(timeRequest, 以AbortController中止)與Node內建fetch(undici)之連線、標頭、本體之逾時, 任一先到皆為timeout
let TIMEOUT_CODES = new Set(['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'])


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
 * @param {Integer} [opt.timeRetry=1000] - 第i次重試前等待timeRetry*3^(i-1)毫秒(預設1、3、9秒；非負整數，上限2147483647)，每次等待不超過timeRetryMax；429附Retry-After者改等其秒數(timeRetry為0時亦同)
 * @param {Integer} [opt.timeRetryMax=60000] - 每次等待之上限毫秒數(非負整數，上限2147483647)；429而Retry-After超過此值時不再重試並標記halted
 * @param {Integer} [opt.timeRequest=30000] - 單一請求之逾時毫秒數(1~300000，自送出至收完回應)
 * @param {Integer} [opt.timeInterval=700] - 同一行程之同一執行緒內任兩次請求(含重試)送出之最短間隔毫秒數(非負整數，上限2147483647)，0代表不節制
 * @returns {Object} 回傳物件 { retryTimes, timeRetry, timeRetryMax, timeRequest, timeInterval }
 */
let getFetchOpts = (opt = {}) => {
    return readFetchOpts(getOptReader('w-dwdata-yahoo getFetchOpts', opt, { keys: FETCH_KEYS }))
}


//GATE_KEY, 請求之節制之狀態所在(globalThis之鍵): 同一行程之同一執行緒內本套件之各份模組(如兩個各自內嵌本套件之bundle)共用同一節制; worker_threads之各執行緒各有其globalThis而各自節制; 鍵名帶版本, 狀態之形狀 { last, chain } 為跨版本之契約(形狀改變時改用新鍵)
let GATE_KEY = Symbol.for('w-dwdata-yahoo.gate.v1')


//getGate, 取得節制之狀態(無則建立)
let getGate = () => {
    let g = globalThis[GATE_KEY]
    if (typeof g !== 'object' || g === null) {
        g = { last: -Infinity, chain: Promise.resolve() }
        globalThis[GATE_KEY] = g
    }
    return g
}


//waitGate, 等到可送出請求為止, 回傳實際等待之毫秒數; gap為0時不節制(不更新上次送出之時刻); 以Promise串排序, 並行呼叫亦依序通過
let waitGate = (gap) => {
    if (gap <= 0) {
        return Promise.resolve(0)
    }
    let g = getGate()
    let p = g.chain.then(async () => {
        let w = Math.min(g.last + gap - timers.now(), gap) //時鐘往回撥時不超過gap
        if (w > 0) {
            await timers.sleep(w)
        }
        else {
            w = 0
        }
        g.last = timers.now()
        return w
    })
    g.chain = p.catch(() => {})
    return p
}


//resetGate, 重設節制之狀態(供測試; 就地重設, 各份模組皆見同一狀態)
let resetGate = () => {
    let g = getGate()
    g.last = -Infinity
    g.chain = Promise.resolve()
}


//originOf, 網址之來源(scheme、主機與埠), 無法解析時為null
let originOf = (u) => {
    try {
        return new URL(u).origin
    }
    catch (err) {
        return null
    }
}


//parseData, 回應之本體: 不看Content-Type一律試JSON.parse, 失敗保留原文(同axios之forcedJSONParsing)
let parseData = (text) => {
    try {
        return JSON.parse(text)
    }
    catch (err) {
        return text
    }
}


/**
 * 送出一次GET(內部使用；Node內建fetch)：自送出至收完回應(含本體)超過timeRequest即中止；任何HTTP狀態皆回傳回應而不拋。
 * 回應為 { status, headers(小寫鍵之一般物件), data }(data為JSON.parse之結果，失敗為原文)；標頭已到而本體失敗(逾時、切斷、解壓失敗)者bodyFailed為true、data為null；轉址後之最終網址與url不同源者crossOrigin為true(不讀其本體)。
 *
 * @async
 * @function requestOnce
 * @param {String} url - 完整之請求網址
 * @param {String} userAgent - User-Agent
 * @param {Integer} timeRequest - 逾時毫秒數
 * @returns {Promise} resolve回傳 { response, err, aborted, bodyFailed, crossOrigin }
 */
let requestOnce = async (url, userAgent, timeRequest) => {
    let ac = new AbortController()
    let timer = setTimeout(() => {
        ac.abort()
    }, timeRequest)
    try {
        let res = null
        try {
            res = await fetch(url, {
                method: 'GET',
                headers: {
                    'User-Agent': userAgent,
                    'Accept': 'application/json',
                },
                redirect: 'follow',
                signal: ac.signal,
            })
        }
        catch (err) {
            return { response: null, err, aborted: ac.signal.aborted, bodyFailed: false, crossOrigin: false }
        }
        let headers = {}
        for (let [k, v] of res.headers) {
            headers[k] = v
        }
        let response = { status: res.status, headers, data: null }
        let o = originOf(res.url)
        if (o === null || o !== originOf(url)) {
            pm2resolve(() => res.body?.cancel())() //不讀他源之本體; 不等待取消完成: 取消遲遲未完成者不停住請求(逾時亦解不開此處之等待), 取消失敗不影響分類
            return { response, err: null, aborted: false, bodyFailed: false, crossOrigin: true }
        }
        let text = null
        try {
            text = await res.text()
        }
        catch (err) {
            return { response, err, aborted: ac.signal.aborted, bodyFailed: true, crossOrigin: false }
        }
        response.data = parseData(text)
        return { response, err: null, aborted: false, bodyFailed: false, crossOrigin: false }
    }
    finally {
        clearTimeout(timer)
    }
}


//RE_RA_DATE, Retry-After之IMF-fixdate(如'Thu, 01 Jan 2015 00:00:00 GMT'; 擷取日、月名、年、時、分、秒); RE_RA_INT, 非負整數秒(皆為sticky, 自指定位置比對)
let RE_RA_DATE = /[A-Za-z]{3}, (\d{2}) ([A-Za-z]{3}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT/y
let RE_RA_INT = /\d+/y
let MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']


//isOws, HTTP之選擇性空白(空格與tab)
let isOws = (c) => {
    return c === ' ' || c === '\t'
}


//toDateMs, IMF-fixdate之比對結果(UTC)轉為毫秒; 日期不存在(如2月30日)、時分超出範圍、秒超過60、月名不合者為null. 日期與時分以wsemi之istime驗(istime不收秒60, 故以秒00驗, 閏秒另加). 不以Date.parse解析原文: 其寬鬆解析把年份0000~0099當成1950~2049年、不存在之日期順延
let toDateMs = ([, d, mon, y, hh, mm, ss]) => {
    let t = `${y}-${String(MONTHS.indexOf(mon) + 1).padStart(2, '0')}-${d}T${hh}:${mm}:00`
    if (Number(ss) > 60 || !istime(t)) {
        return null
    }
    return Date.parse(`${t}Z`) + Number(ss) * 1000
}


/**
 * Retry-After標頭轉為毫秒(內部使用)：各項為非負整數秒或IMF-fixdate格式之HTTP日期(月名區分大小寫；不存在之日期、時分超出範圍、秒超過60者為無效之項；年份0000~9999照其值)；多個Retry-After被接合為以逗號分隔之一串者依文法逐項解析(日期內之逗號不切開)，略去不合之項、取有效者之最長；全無有效之項時為null。過去之日期為0。
 *
 * @function parseRetryAfter
 * @param {Object} response - 回應 { headers }
 * @returns {Number|null} 回傳毫秒數或null
 */
let parseRetryAfter = (response) => {
    let v = get(response, ['headers', 'retry-after'])
    if (typeof v === 'number') {
        return Number.isInteger(v) && v >= 0 ? v * 1000 : null
    }
    if (typeof v !== 'string') {
        return null
    }
    let n = v.length
    let best = null
    let p = 0
    while (true) {
        while (p < n && isOws(v[p])) {
            p++
        }
        let ms = null
        let end = -1
        RE_RA_DATE.lastIndex = p
        let m = RE_RA_DATE.exec(v)
        if (m !== null) {
            let t = toDateMs(m)
            if (t !== null) {
                ms = Math.max(0, t - timers.now())
            }
            end = p + m[0].length
        }
        else {
            RE_RA_INT.lastIndex = p
            m = RE_RA_INT.exec(v)
            if (m !== null) {
                ms = Number(m[0]) * 1000
                end = p + m[0].length
            }
        }
        let q = end
        if (q >= 0) {
            while (q < n && isOws(v[q])) {
                q++
            }
        }
        let valid = q >= 0 && (q === n || v[q] === ',')
        if (valid && ms !== null && (best === null || ms > best)) {
            best = ms
        }
        let c = valid ? q : v.indexOf(',', p)
        if (c < 0 || c >= n) {
            break
        }
        p = c + 1
    }
    return best
}


//errCode, 錯誤碼: err.cause.code優先(fetch之網路錯誤為TypeError, 系統錯誤碼在cause), 其次err.code; 非字串為null
let errCode = (err) => {
    try {
        let c = get(err, ['cause', 'code'])
        if (typeof c === 'string') {
            return c
        }
        c = get(err, 'code')
        return typeof c === 'string' ? c : null
    }
    catch (e) {
        return null
    }
}


/**
 * 將一次請求之結果分類。
 * kind：'ok'(HTTP 2xx且回應含chart.result[0]與其meta)、'invalidResponse'(HTTP 2xx而回應不合格式，例如代理或防火牆之HTML頁面；或轉址至與endpoint不同源之網址，不論狀態；重試)、'notFound'(404，或HTTP 2xx而chart.error之code為'Not Found'；無此代號，不重試)、'noData'(400而說明為'Data doesn't exist'；請求之期間無資料，例如全在未來，不重試)、'badRequest'(其餘400，不重試)、'rateLimited'(429，重試)、'blocked'(403，重試)、'httpError'(其餘之HTTP狀態；5xx重試，其餘不重試)、'timeout'(逾時，重試)、'network'(連線錯誤等無回應，重試)。
 * 標頭已到而本體失敗者：429與403依狀態分類(保住Retry-After之等待與halted)，其餘依本體之錯誤歸'timeout'或'network'。
 *
 * @function classifyResult
 * @param {Object} rr - requestOnce之回傳 { response, err, aborted, bodyFailed, crossOrigin }
 * @returns {Object} 回傳物件 { kind, httpStatus, code, retryAfter, retry }，code為來源錯誤回應之code字串或錯誤碼(無則null)，retryAfter為Retry-After之毫秒數(無則null)，retry為是否重試
 */
let classifyResult = (rr) => {
    let response = rr.response
    if (rr.crossOrigin === true) {
        return { kind: 'invalidResponse', httpStatus: response.status, code: null, retryAfter: null, retry: true }
    }
    let byStatus = rr.bodyFailed === true && (response.status === 429 || response.status === 403)
    if (rr.err && !byStatus) {
        let code = errCode(rr.err)
        let isTimeout = rr.aborted === true || TIMEOUT_CODES.has(code)
        return {
            kind: isTimeout ? 'timeout' : 'network',
            httpStatus: null,
            code,
            retryAfter: null,
            retry: true,
        }
    }
    let s = response.status
    let data = response.data
    let chart = get(data, 'chart')
    let ec = get(chart, 'error.code', null)
    if (typeof ec !== 'string') {
        ec = null
    }
    let ed = get(chart, 'error.description', '')
    if (typeof ed !== 'string') {
        ed = ''
    }
    if (s >= 200 && s < 300) {
        let r0 = isarr(get(chart, 'result')) ? get(chart, ['result', 0]) : null
        if (isobj(r0) && isobj(r0.meta)) {
            return { kind: 'ok', httpStatus: s, code: null, retryAfter: null, retry: false }
        }
        if (ec === 'Not Found') {
            return { kind: 'notFound', httpStatus: s, code: ec, retryAfter: null, retry: false }
        }
        return { kind: 'invalidResponse', httpStatus: s, code: ec, retryAfter: null, retry: true }
    }
    let retryAfter = parseRetryAfter(response)
    if (s === 429) {
        return { kind: 'rateLimited', httpStatus: s, code: ec, retryAfter, retry: true }
    }
    if (s === 403) {
        return { kind: 'blocked', httpStatus: s, code: ec, retryAfter, retry: true }
    }
    if (s === 404) {
        return { kind: 'notFound', httpStatus: s, code: ec, retryAfter, retry: false }
    }
    if (s === 400) {
        if (ed.startsWith('Data doesn\'t exist')) {
            return { kind: 'noData', httpStatus: s, code: ec, retryAfter, retry: false }
        }
        return { kind: 'badRequest', httpStatus: s, code: ec, retryAfter, retry: false }
    }
    return { kind: 'httpError', httpStatus: s, code: ec, retryAfter, retry: s >= 500 }
}


/**
 * 以重試取得一次圖表回應(內部使用)。
 * 每次送出前經節制(同一行程之同一執行緒內任兩次請求之送出至少相隔fo.timeInterval毫秒；同一次嘗試內之轉址不再經節制)。第i次重試前等待timeRetry*3^(i-1)毫秒(不超過timeRetryMax)；429附Retry-After者改等其值，超過timeRetryMax則不再重試。429或403用盡重試、或429之Retry-After超過上限時回傳halted為true，令呼叫端停止送出後續請求(續送會延長封鎖)。
 *
 * @async
 * @function requestChart
 * @param {String} url - 完整之請求網址
 * @param {Object} fo - readFetchOpts之回傳
 * @param {Object} [hooks={}] - { userAgent, onAttempt(response, c), log(msg), onTrace(e) }；onTrace之事件(同步呼叫，凍結物件，拋錯忽略)：'gate'(含ms，節制等待)、'attempt'(含n)、'result'(含n、kind、httpStatus)、'retry'(含n、ms、kind，即將等待ms毫秒後重試)、'done'(含kind、attempts)
 * @returns {Promise} resolve回傳 { kind, httpStatus, code, attempts, halted, haltKind, response, data }，kind見classifyResult，data於kind為'ok'時為chart.result[0]，否則為null
 */
let requestChart = async (url, fo, hooks = {}) => {
    let trace = getTrace(hooks)
    let userAgent = isUserAgent(hooks.userAgent) ? hooks.userAgent : USER_AGENT
    let attempts = 0
    let halted = false
    let haltKind = null
    let c = null
    let rr = null
    let i = 0
    while (true) {
        let w = await waitGate(fo.timeInterval)
        if (trace && w > 0) {
            trace('gate', { ms: w })
        }
        attempts++
        if (trace) {
            trace('attempt', { n: attempts })
        }
        rr = await requestOnce(url, userAgent, fo.timeRequest)
        c = classifyResult(rr)
        if (trace) {
            trace('result', { n: attempts, kind: c.kind, httpStatus: c.httpStatus })
        }
        if (hooks.onAttempt) {
            hooks.onAttempt(rr.response, c)
        }
        if (c.kind === 'ok') {
            break
        }
        if (!c.retry) {
            break
        }
        if (c.kind === 'rateLimited' && c.retryAfter !== null && c.retryAfter > fo.timeRetryMax) {
            halted = true
            haltKind = c.kind
            break
        }
        if (i >= fo.retryTimes) {
            if (c.kind === 'rateLimited' || c.kind === 'blocked') {
                halted = true
                haltKind = c.kind
            }
            break
        }
        i++
        let ms = Math.min(fo.timeRetry * Math.min(3 ** (i - 1), fo.timeRetryMax), fo.timeRetryMax) //倍數先封頂再乘: 次數很多時3之次方為Infinity, 與0相乘得NaN; timeRetry為正整數時結果與直接相乘者相同
        if (c.kind === 'rateLimited' && c.retryAfter !== null) {
            ms = c.retryAfter
        }
        if (hooks.log) {
            hooks.log(`retry ${i}/${fo.retryTimes} after ${ms}ms, kind[${c.kind}] status[${c.httpStatus}]`)
        }
        if (trace) {
            trace('retry', { n: i, ms, kind: c.kind })
        }
        await timers.sleep(ms)
    }
    if (trace) {
        trace('done', { kind: c.kind, attempts })
    }
    return {
        kind: c.kind,
        httpStatus: c.httpStatus,
        code: c.code,
        attempts,
        halted,
        haltKind,
        response: rr.response,
        data: c.kind === 'ok' ? get(rr.response.data, ['chart', 'result', 0]) : null,
    }
}


export { USER_AGENT, FETCH_KEYS, TIMEOUT_CODES, GATE_KEY, isUserAgent, readFetchOpts, getFetchOpts, resetGate, requestOnce, parseRetryAfter, classifyResult, requestChart }
export default requestChart
