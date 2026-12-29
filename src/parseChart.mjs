import get from 'lodash-es/get.js'
import isarr from 'wsemi/src/isarr.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import date2dayTZ from 'wsemi/src/date2dayTZ.mjs'


//isPos, 為有限且大於0之數字(型別須為number, 不收數字字串)
let isPos = (v) => {
    return typeof v === 'number' && Number.isFinite(v) && v > 0
}


/**
 * 將epoch秒依單一之UTC偏移秒換算為當地日期字串'YYYY-MM-DD'(內部使用；只供時區名不可用時，見dayOfZone)。
 *
 * @function toLocalDay
 * @param {Number} sec - epoch秒
 * @param {Number} off - UTC偏移秒(如台北為28800、紐約冬令為-18000)
 * @returns {String|null} 回傳日期字串，sec非有限數字或超出可表示範圍時為null
 */
let toLocalDay = (sec, off) => {
    if (typeof sec !== 'number' || !Number.isFinite(sec)) {
        return null
    }
    let ms = (sec + off) * 1000
    if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) {
        return null
    }
    let s = new Date(ms).toISOString().slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) { //年份超出0000~9999時為'+010000-..'或'-000001-..'
        return null
    }
    return s
}


/**
 * 產生將epoch秒換算為交易所當地日期之函數(內部使用)：以IANA時區名逐筆換算(wsemi之date2dayTZ；日光節約之偏移依各筆之時刻)；時區名缺、非字串或Intl不接受者，改以gmtoffset換算(toLocalDay)。
 * 不以單一之gmtoffset換算全部：其為回應當下之偏移，以當地午夜為時間戳之商品(外匯、期貨)於冬季查詢時，夏令期間之日期會少一天。
 *
 * @function dayOfZone
 * @param {*} tzName - 來源之meta.exchangeTimezoneName
 * @param {Number} off - UTC偏移秒(時區名不可用時才用)
 * @returns {Function} 回傳函數 (sec)=>日期字串'YYYY-MM-DD'，sec非有限數字或超出可表示範圍時為null
 */
let dayOfZone = (tzName, off) => {
    if (date2dayTZ(0, tzName) === '') {
        return (sec) => toLocalDay(sec, off)
    }
    return (sec) => {
        if (typeof sec !== 'number') { //null與數字字串乘以1000會成為數字, 不可當成時刻
            return null
        }
        return date2dayTZ(sec * 1000, tzName) || null
    }
}


/**
 * 將來源圖表回應(chart.result[0])整理為日線(內部使用)。
 * 清理與還原之規則(見sgud/rule/rulebook.md)：
 * (1)各日之日期為交易所當地之交易日：timestamp逐筆依meta.exchangeTimezoneName(IANA時區名)換算；時區名缺、非字串或Intl不接受者，改以timestamp加meta.gmtoffset後取日期(gmtoffset須為有限之number且在±64800秒(±18小時)內，否則以0計)；
 * (2)開高低收或還原收盤有缺(null、非數字)或非正，或最高小於最低，或還原之開高低(OpenAdj、HighAdj、LowAdj)非正之有限數字(溢位或下溢)者剔除；來源無還原收盤陣列(例如部分指數)，或其長度與timestamp不同(含空陣列)時，還原收盤取收盤；
 * (3)useOpenBar不為true時，剔除尚未收盤之當日列(now早於meta.currentTradingPeriod.regular.end，且該列之時刻不早於其start)；
 * (4)不在[timeStart, timeEnd]內之日(以當地日期比較，含兩端)剔除；
 * (5)同一當地日期有多筆時，依時刻先後留最後一筆(先剔除無效者再比較)；
 * (6)最高取最高、開盤、收盤之最大，最低取最低、開盤、收盤之最小；成交量非有限或為負者以0計；
 * (7)還原：f = 還原收盤 / 收盤，OpenAdj = Open * f，HighAdj = High * f，LowAdj = Low * f，CloseAdj = 還原收盤(恆等於AdjClose)；
 * (8)日期嚴格遞增。
 * 除權息事件(events.dividends)與分割事件(events.splits)取在[timeStart, timeEnd]內者，依日期排序；事件之時刻取其date，未給或為null者取其鍵(只收十進位整數字串，否則略過該筆)，給了而非有效時刻者略過該筆，換算為日期之規則同(1)。
 *
 * @function parseChart
 * @param {Object} r0 - chart.result[0]
 * @param {Object} [opt={}] - 設定
 * @param {String} opt.timeStart - 起日(含)'YYYY-MM-DD'
 * @param {String} opt.timeEnd - 迄日(含)'YYYY-MM-DD'
 * @param {Boolean} [opt.useOpenBar=false] - 是否保留尚未收盤之當日列
 * @param {Number} [opt.nowSec] - 現在之epoch秒，供判定當日列是否已收盤
 * @returns {Object} 回傳物件 { rows, dividends, splits, meta, stats }；rows之各列為 { time, Open, High, Low, Close, Volumn, AdjClose, OpenAdj, HighAdj, LowAdj, CloseAdj }；dividends之各列為 { date, amount }；splits之各列為 { date, numerator, denominator, splitRatio }；meta為 { currency, exchangeTimezoneName, gmtoffset }；stats為 { total, invalid, openBar, outOfRange, duplicate, kept }(來源列數與各剔除之列數)
 */
let parseChart = (r0, opt = {}) => {
    let timeStart = opt.timeStart
    let timeEnd = opt.timeEnd
    let useOpenBar = opt.useOpenBar === true
    let nowSec = opt.nowSec

    //meta, gmtoffset只收有限之number且在±18小時內(ISO 8601之偏移上限; Number.isFinite不轉換型別; 不用Number(): 遇物件會執行其valueOf與toString而可能拋錯)
    let off = get(r0, 'meta.gmtoffset')
    if (!Number.isFinite(off) || Math.abs(off) > 64800) {
        off = 0
    }
    let currency = get(r0, 'meta.currency')
    let tzName = get(r0, 'meta.exchangeTimezoneName')
    let dayOf = dayOfZone(tzName, off) //日線與事件共用
    let meta = {
        currency: isestr(currency) ? currency : null,
        exchangeTimezoneName: isestr(tzName) ? tzName : null,
        gmtoffset: off,
    }

    //ts, quote, adj
    let ts = get(r0, 'timestamp')
    if (!isarr(ts)) {
        ts = []
    }
    let q = get(r0, ['indicators', 'quote', 0])
    if (!isobj(q)) {
        q = {}
    }
    let col = (k) => {
        let a = q[k]
        return isarr(a) ? a : []
    }
    let vo = col('open')
    let vh = col('high')
    let vl = col('low')
    let vc = col('close')
    let vv = col('volume')
    let adj = get(r0, ['indicators', 'adjclose', 0, 'adjclose'])
    let hasAdj = isarr(adj) && adj.length === ts.length //空陣列或長度不符者無從對應各日, 視為沒有還原收盤(日線照留)

    //openBar, 目前之交易時段(尚未結束者其當日列未定稿)
    let regStart = get(r0, 'meta.currentTradingPeriod.regular.start')
    let regEnd = get(r0, 'meta.currentTradingPeriod.regular.end')
    let sessionOpen = !useOpenBar && isPos(regStart) && isPos(regEnd) && typeof nowSec === 'number' && nowSec < regEnd

    let st = { total: ts.length, invalid: 0, openBar: 0, outOfRange: 0, duplicate: 0, kept: 0 }

    //cands, 有效之候選列
    let cands = []
    for (let i = 0; i < ts.length; i++) {
        let t = ts[i]
        let day = dayOf(t)
        let o = vo[i]
        let h = vh[i]
        let l = vl[i]
        let c = vc[i]
        let a = hasAdj ? adj[i] : c
        if (day === null || !isPos(o) || !isPos(h) || !isPos(l) || !isPos(c) || !isPos(a) || h < l) {
            st.invalid++
            continue
        }
        //還原值溢位(如還原收盤極大而收盤極小)或下溢為0者剔除: 各Adj須為正之有限數字
        let f = a / c
        let high = Math.max(h, o, c)
        let low = Math.min(l, o, c)
        let oa = o * f
        let ha = high * f
        let la = low * f
        if (!isPos(oa) || !isPos(ha) || !isPos(la)) {
            st.invalid++
            continue
        }
        if (sessionOpen && t >= regStart) {
            st.openBar++
            continue
        }
        if (day < timeStart || day > timeEnd) {
            st.outOfRange++
            continue
        }
        let v = vv[i]
        cands.push({ i, t, day, o, high, low, c, a, oa, ha, la, v: (typeof v === 'number' && Number.isFinite(v) && v > 0) ? v : 0 })
    }

    //byDay, 同一當地日期依時刻先後(同時刻依來源順序)留最後一筆
    cands.sort((x, y) => (x.t - y.t) || (x.i - y.i))
    let byDay = new Map()
    for (let x of cands) {
        if (byDay.has(x.day)) {
            st.duplicate++
        }
        byDay.set(x.day, x)
    }

    //rows
    let rows = []
    for (let day of [...byDay.keys()].sort()) {
        let x = byDay.get(day)
        rows.push({
            time: `${day}T00:00:00`,
            Open: x.o,
            High: x.high,
            Low: x.low,
            Close: x.c,
            Volumn: x.v,
            AdjClose: x.a,
            OpenAdj: x.oa,
            HighAdj: x.ha,
            LowAdj: x.la,
            CloseAdj: x.a,
        })
    }
    st.kept = rows.length

    //events
    let evs = (obj, build) => {
        let rs = []
        if (!isobj(obj)) {
            return rs
        }
        for (let [k, e] of Object.entries(obj)) {
            if (!isobj(e)) {
                continue
            }
            let sec = e.date
            if (sec === undefined || sec === null) { //缺date時取鍵: 只收十進位整數字串(1970年以前為負), 其餘(如空字串, Number()得0)無日期而略過; 給了而非數字者不改取鍵, 由dayOf得null而略過
                sec = /^-?\d+$/.test(k) ? Number(k) : null
            }
            let day = dayOf(sec)
            if (day === null || day < timeStart || day > timeEnd) {
                continue
            }
            let r = build(day, e)
            if (r !== null) {
                rs.push(r)
            }
        }
        rs.sort((x, y) => (x.date < y.date ? -1 : (x.date > y.date ? 1 : 0)))
        return rs
    }
    let dividends = evs(get(r0, 'events.dividends'), (day, e) => {
        return isPos(e.amount) ? { date: day, amount: e.amount } : null
    })
    let splits = evs(get(r0, 'events.splits'), (day, e) => {
        if (!isPos(e.numerator) || !isPos(e.denominator)) {
            return null
        }
        return { date: day, numerator: e.numerator, denominator: e.denominator, splitRatio: `${e.numerator}:${e.denominator}` }
    })

    return { rows, dividends, splits, meta, stats: st }
}


export { toLocalDay, parseChart }
export default parseChart
