import addDay from 'wsemi/src/addDay.mjs'
import date2dayTZ from 'wsemi/src/date2dayTZ.mjs'
import fsWriteTextAtomic from 'wsemi/src/fsWriteTextAtomic.mjs'
import getDiagBriefErr from 'wsemi/src/getDiagBriefErr.mjs'
import isday from 'wsemi/src/isday.mjs'
import { showCode, readFdWrite } from 'w-dwdata-source/src/WDwdataSource.mjs'
import runtime from './runtime.mjs'
import { DOWNLOAD_KEYS, downloadDataDetail } from './downloadData.mjs'


//預設之起日(來源可回應之最早日), 預設即下載全部歷史
let DAY_START = '1900-01-01'


//SAVE_KEYS, 存檔所讀之opt之鍵(快照之範圍)
let SAVE_KEYS = [...DOWNLOAD_KEYS, 'dayStart', 'fdData']


/**
 * 讀取存檔之嚴格鍵(內部使用)：dayStart(決定資料口徑)、fdData(決定寫入目標)給了而無效或讀取拋錯即拋(不帶輸入值)。
 *
 * @function readSaveStrict
 * @param {Function} rd - wsemi之getOptReader之回傳(入口之讀取函數)
 * @returns {Object} 回傳物件 { dayStart, fdData }
 */
let readSaveStrict = (rd) => {
    let dayStart = rd.strict('dayStart', DAY_START, isday, 'a date string YYYY-MM-DD')
    let fdData = readFdWrite(rd)
    return { dayStart, fdData }
}


//toText, 檔案內容: 各列各佔一行, 便於以文字比對與檢視
let toText = (head, rows, dividends, splits) => {
    let ls = (arr) => {
        return arr.length === 0 ? '[]' : `[\n${arr.map((v) => `    ${JSON.stringify(v)}`).join(',\n')}\n  ]`
    }
    let hs = Object.entries(head).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
    return `{\n${hs.join(',\n')},\n  "rows": ${ls(rows)},\n  "dividends": ${ls(dividends)},\n  "splits": ${ls(splits)}\n}\n`
}


/**
 * 下載並整檔覆寫存檔(內部使用，供saveData與syncData之各輪)。設定已於入口檢測並存為快照(含絕對路徑fp)。
 *
 * @async
 * @function saveWithSettings
 * @param {Object} s - 設定 { name, code, dayStart, fp, endpoint, useEvents, useOpenBar, userAgent, useShowLog, fo, onTrace }
 * @returns {Promise} resolve回傳物件，同saveData
 */
let saveWithSettings = async (s) => {
    let name = s.name
    let code = s.code
    let dayStart = s.dayStart
    let fp = s.fp

    //result, 結果
    let res = {
        status: 'failed',
        kind: '',
        httpStatus: null,
        attempts: 0,
        halted: false,
        code,
        fp,
        n: 0,
        first: null,
        last: null,
        nDividends: 0,
        nSplits: 0,
    }

    //timeEnd, UTC之明日(涵蓋當地時區領先UTC之今日; 其後無資料, 多要無妨)
    let tReq = runtime.timers.now()
    let timeEnd = addDay(date2dayTZ(tReq, 'UTC'), 1)
    if (dayStart > timeEnd) { //addDay回''(UTC之今日為9999-12-31, 或時鐘超出0000~9999年)時亦取起日: ''小於任何日字串
        timeEnd = dayStart
    }

    //download
    if (s.useShowLog) {
        console.log(`get ${name} ${code} [${dayStart}] -> [${timeEnd}] downloading...`)
    }
    let d = await downloadDataDetail({ ...s, timeStart: dayStart, timeEnd })
    res.kind = d.kind
    res.httpStatus = d.httpStatus
    res.attempts = d.attempts
    res.halted = d.halted

    //failed, 不寫檔
    if (d.result === undefined) {
        return res
    }

    //nodata, 不寫檔(不以空內容覆蓋既有檔)
    if (d.rows.length === 0) {
        res.status = 'nodata'
        if (s.useShowLog) {
            console.log(`get ${name} ${code} [${dayStart}] -> [${timeEnd}] no data`)
        }
        return res
    }

    //save, 整檔原子覆寫
    let head = {
        v: 1,
        code,
        currency: d.meta.currency,
        exchangeTimezoneName: d.meta.exchangeTimezoneName,
        gmtoffset: d.meta.gmtoffset,
        dayStart,
        dayEnd: timeEnd,
        fetchedAt: new Date(tReq).toISOString(),
    }
    let w = fsWriteTextAtomic(fp, toText(head, d.rows, d.dividends, d.splits))
    if (w.error) {
        res.kind = 'saveError'
        console.log('can not save file', fp, `code[${showCode(getDiagBriefErr(w.error).errCode)}]`) //只印代碼, 不印錯誤原文
        return res
    }
    res.status = 'saved'
    res.n = d.rows.length
    res.first = d.rows[0].time.slice(0, 10)
    res.last = d.rows[d.rows.length - 1].time.slice(0, 10)
    res.nDividends = d.dividends.length
    res.nSplits = d.splits.length
    if (s.useShowLog) {
        console.log(`get ${name} ${code} [${dayStart}] -> [${timeEnd}] finish, rows[${res.n}] ${res.first} ~ ${res.last}`)
    }

    return res
}


export { DAY_START, SAVE_KEYS, readSaveStrict, toText, saveWithSettings }
export default saveWithSettings
