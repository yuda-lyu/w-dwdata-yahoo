import isday from 'wsemi/src/isday.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import maskDiagCtrl from 'wsemi/src/maskDiagCtrl.mjs'
import timers from './timers.mjs'
import { USER_AGENT, FETCH_KEYS, isUserAgent, readFetchOpts, requestChart } from './requestChart.mjs'
import { parseChart } from './parseChart.mjs'


//資料來源之圖表介面(非官方, 無服務保證)
let ENDPOINT = 'https://query1.finance.yahoo.com/v8/finance/chart/'


//來源可回應之最早與最晚之epoch秒(1900-01-01與約2286年), 請求之period1與period2夾在其內
let SEC_MIN = -2208988800
let SEC_MAX = 9999999999


//DOWNLOAD_KEYS, 下載所讀之opt之鍵(快照之範圍; 不含debug與funLog, 見createDwdata之keysOf)
let DOWNLOAD_KEYS = ['endpoint', 'useEvents', 'useOpenBar', 'userAgent', 'useShowLog', ...FETCH_KEYS, 'onTrace']


//RE_ENDPOINT_BAD, endpoint之原字串不得含之字元: 空白、控制字元、反斜線、'?'、'#'(空之'?'與'#'及尾端空白於解析後消失, 使檢查之值與使用之值不同)
let RE_ENDPOINT_BAD = /[\s\u0000-\u001F\u007F-\u009F\\?#]/ // eslint-disable-line no-control-regex


//RE_ENDPOINT_HEAD, endpoint之原字串須以'http://'或'https://'接主機起首(協定之單一判定; 不收'http:///x'等經解析後才補成另一主機之寫法)
let RE_ENDPOINT_HEAD = /^https?:\/\/[^/]/i


let DESC_ENDPOINT = 'an http or https URL without credentials, query, fragment or spaces'


/**
 * 將endpoint轉為使用之值(內部使用)：原字串須為非空字串、不含空白、控制字元、反斜線、'?'、'#'，可解析為http或https之網址且不含帳密；使用之值取自解析結果(來源加路徑，路徑補結尾之'/')，使檢查之值即使用之值。不合者回傳null。
 *
 * @function toEndpoint
 * @param {*} v - endpoint
 * @returns {String|null} 回傳使用之網址或null
 */
let toEndpoint = (v) => {
    if (typeof v !== 'string' || !RE_ENDPOINT_HEAD.test(v) || RE_ENDPOINT_BAD.test(v)) {
        return null
    }
    if (v.slice(v.indexOf('//') + 2).split('/')[0].includes('@')) {
        return null //主機段含帳密之語法(含空之帳密, 如'http://:@h/'); 帳密之單一判定: 解析後之username與password只來自主機段之'@'('?'、'#'、反斜線已於上拒), 故不另驗
    }
    let u = null
    try {
        u = new URL(v)
    }
    catch (err) {
        return null
    }
    let p = u.pathname
    if (!p.endsWith('/')) {
        p = `${p}/`
    }
    return `${u.origin}${p}`
}


/**
 * 檢測必須參數timeStart與timeEnd(內部使用)，無效即拋(固定訊息，不帶輸入值)。
 *
 * @function checkTimes
 * @param {*} timeStart - 起日
 * @param {*} timeEnd - 迄日
 */
let checkTimes = (timeStart, timeEnd) => {
    if (!isday(timeStart)) {
        throw new Error('invalid timeStart: must be a date string YYYY-MM-DD')
    }
    if (!isday(timeEnd)) {
        throw new Error('invalid timeEnd: must be a date string YYYY-MM-DD')
    }
    if (timeStart > timeEnd) {
        throw new Error('invalid timeEnd: must be a date string YYYY-MM-DD not earlier than timeStart')
    }
}


/**
 * 讀取下載之嚴格鍵(下載來源與決定資料口徑之選項；內部使用)：endpoint、useEvents、useOpenBar以wsemi之rd.strict讀取，給了而無效或讀取拋錯即拋'invalid opt.<名稱>: must be <種類>'(不帶輸入值)。
 *
 * @function readDownloadStrict
 * @param {Function} rd - wsemi之getOptReader之回傳(入口之讀取函數)
 * @returns {Object} 回傳物件 { endpoint, useEvents, useOpenBar }
 */
let readDownloadStrict = (rd) => {
    let ep = rd.strict('endpoint', ENDPOINT, (v) => toEndpoint(v) !== null, DESC_ENDPOINT)
    let endpoint = toEndpoint(ep)
    let useEvents = rd.strict('useEvents', false, isbol, 'a boolean')
    let useOpenBar = rd.strict('useOpenBar', false, isbol, 'a boolean')
    return { endpoint, useEvents, useOpenBar }
}


/**
 * 讀取下載之執行參數(內部使用)：userAgent、useShowLog、請求之選項、onTrace給了而無效或讀取拋錯改用預設(不拋；opt.debug為true時另警告)。
 *
 * @function readDownloadRun
 * @param {Function} rd - wsemi之getOptReader之回傳(入口之讀取函數)
 * @returns {Object} 回傳物件 { userAgent, useShowLog, fo, onTrace }
 */
let readDownloadRun = (rd) => {
    let userAgent = rd('userAgent', USER_AGENT, isUserAgent, 'a string of 1 to 256 visible ASCII characters', `'${USER_AGENT}'`)
    let useShowLog = rd('useShowLog', false, isbol, 'a boolean', 'false')
    let fo = readFetchOpts(rd)
    let onTrace = rd('onTrace', null, isfun, 'a function', 'null')
    return { userAgent, useShowLog, fo, onTrace }
}


//showCode, 錯誤碼(來源之遠端字串, 或寫檔失敗之代碼)供log: 控制字元經wsemi之maskDiagCtrl換成?, 至多40字元
let showCode = (code) => {
    if (typeof code !== 'string') {
        return 'null'
    }
    return [...maskDiagCtrl(code.slice(0, 80))].slice(0, 40).join('') //先截80個UTF-16碼元(不少於40個字元)再遮罩, 免得處理極長之遠端字串
}


/**
 * 下載指定代號於指定期間之日線，並依除權息與分割還原價格(內部使用，供downloadData與saveData)。設定已於入口檢測並存為快照。
 *
 * @async
 * @function downloadDataDetail
 * @param {Object} s - 設定 { code, timeStart, timeEnd, endpoint, useEvents, useOpenBar, userAgent, useShowLog, fo, onTrace }
 * @returns {Promise} resolve回傳 { result, rows, dividends, splits, meta, stats, kind, httpStatus, attempts, halted, code }；result同downloadData之回傳(請求失敗時為undefined，此時rows、dividends、splits、meta、stats為null)；kind見requestChart(請求被判定為無資料時為'notFound'或'noData'，其rows為空陣列；請求之期間於來源可回應範圍外而不送出請求者kind為'noData'且attempts為0)；halted為是否應停止後續請求；code為資料來源所用之代號
 */
let downloadDataDetail = async (s) => {
    let code = s.code

    //period, 期間前後各放寬(起日前1天、迄日後2天)再依當地日期篩選, 免得依交易所時區換算起迄時差一日
    let p1 = Math.max(Math.floor(Date.parse(`${s.timeStart}T00:00:00Z`) / 1000) - 86400, SEC_MIN)
    let p2 = Math.min(Math.floor(Date.parse(`${s.timeEnd}T00:00:00Z`) / 1000) + 2 * 86400, SEC_MAX)

    //detail
    let detail = {
        result: undefined,
        rows: null,
        dividends: null,
        splits: null,
        meta: null,
        stats: null,
        kind: '',
        httpStatus: null,
        attempts: 0,
        halted: false,
        code,
    }
    let empty = () => {
        detail.rows = []
        detail.dividends = []
        detail.splits = []
        detail.meta = null
        detail.stats = { total: 0, invalid: 0, openBar: 0, outOfRange: 0, duplicate: 0, kept: 0 }
        detail.result = s.useEvents ? { rows: [], dividends: [], splits: [] } : []
    }

    //check, 期間在來源可回應範圍外(例如迄日早於1900年)不送出請求
    if (!(p2 > p1)) {
        detail.kind = 'noData'
        empty()
        return detail
    }

    //url
    let url = `${s.endpoint}${encodeURIComponent(code)}?period1=${p1}&period2=${p2}&interval=1d&events=div%2Csplits`

    //log, onAttempt, 重試與回應不合格式之訊息(只在useShowLog; 重試用盡後之失敗訊息見下, 不受其控制)
    let log = null
    let onAttempt = null
    if (s.useShowLog) {
        log = (msg) => {
            console.log(`get data for symbol[${code}] ${msg}`)
        }
        onAttempt = (response, c) => {
            if (c.kind === 'invalidResponse') {
                console.log(`invalid response for symbol[${code}]`)
            }
        }
    }

    //get, 含重試與逾時
    let hooks = {
        userAgent: s.userAgent,
        onTrace: s.onTrace,
        onAttempt,
        log,
    }
    let d = await requestChart(url, s.fo, hooks)
    detail.kind = d.kind
    detail.httpStatus = d.httpStatus
    detail.attempts = d.attempts
    detail.halted = d.halted

    //無資料(無此代號、期間無資料)
    if (d.kind === 'notFound' || d.kind === 'noData') {
        empty()
        return detail
    }

    //失敗(重試後仍失敗、回應不合格式、參數有誤)
    if (d.kind !== 'ok') {
        console.log(`can not get data for symbol[${code}]`, `kind[${d.kind}] status[${d.httpStatus}] code[${showCode(d.code)}] attempts[${d.attempts}]`)
        return detail
    }

    //parse
    let r = parseChart(d.data, {
        timeStart: s.timeStart,
        timeEnd: s.timeEnd,
        useOpenBar: s.useOpenBar,
        nowSec: Math.floor(timers.now() / 1000),
    })
    detail.rows = r.rows
    detail.dividends = r.dividends
    detail.splits = r.splits
    detail.meta = r.meta
    detail.stats = r.stats
    detail.result = s.useEvents ? { rows: r.rows, dividends: r.dividends, splits: r.splits } : r.rows
    if (s.useShowLog) {
        console.log(`get data for symbol[${code}] ${s.timeStart} -> ${s.timeEnd} rows[${r.rows.length}] invalid[${r.stats.invalid}] openBar[${r.stats.openBar}] duplicate[${r.stats.duplicate}]`)
    }

    return detail
}


export { ENDPOINT, DOWNLOAD_KEYS, DESC_ENDPOINT, toEndpoint, checkTimes, readDownloadStrict, readDownloadRun, showCode, downloadDataDetail }
export default downloadDataDetail
