import addDay from 'wsemi/src/addDay.mjs'
import fx from './fixture.mjs'


//合成之來源圖表回應(chart.result[0])與其輔助; 各根之各欄逐根相異(依根之序號), 看值即知來自哪一根
//時區參數 tz = { gmtoffset, tzName, openHm, crossHm } 可另給(預設取fixture), 供以正負兩種偏移各跑; gmtoffset與tzName須相符(日期依tzName換算)


//TZ, 預設之時區參數
let TZ = { gmtoffset: fx.gmtoffset, tzName: fx.tzName, openHm: fx.openHm, crossHm: fx.crossHm }


//tsLocal, 當地某日某時分之epoch秒(依tz之gmtoffset)
let tsLocal = (day, hm, tz = TZ) => {
    return Date.parse(`${day}T${hm || tz.openHm}:00Z`) / 1000 - tz.gmtoffset
}

//bar, 第i根之各欄(逐根相異: 開、收、高、低、量、還原收盤之比皆隨i改變)
let bar = (i) => {
    let o = 100 + i * 1.5
    let c = o + 0.25 * (i % 3 + 1)
    return {
        o,
        c,
        h: Math.max(o, c) + 1 + i * 0.1,
        l: Math.min(o, c) - 1 - i * 0.1,
        v: 1000 + 13 * i,
        a: c * (0.9 + 0.005 * i),
    }
}

//makeResult, 合成chart.result[0]: n根, 自start日起逐日(不分週末, 解析器不看星期)
let makeResult = (n, opt = {}) => {
    let start = opt.start || '2020-01-02'
    let i0 = opt.i0 || 0
    let tz = opt.tz || TZ
    let r = {
        meta: {
            currency: fx.currency,
            symbol: fx.code,
            exchangeTimezoneName: tz.tzName,
            gmtoffset: tz.gmtoffset,
        },
        timestamp: [],
        indicators: { quote: [{ open: [], high: [], low: [], close: [], volume: [] }], adjclose: [{ adjclose: [] }] },
    }
    for (let k = 0; k < n; k++) {
        let b = bar(i0 + k)
        let day = addDay(start, k)
        if (day === '') { //start非有效日或超出9999年: 夾具本身有誤, 直接拋出(免得產出NaN之時間戳而測試假綠)
            throw new Error(`invalid fixture start: ${start} + ${k}`)
        }
        r.timestamp.push(tsLocal(day, tz.openHm, tz))
        r.indicators.quote[0].open.push(b.o)
        r.indicators.quote[0].high.push(b.h)
        r.indicators.quote[0].low.push(b.l)
        r.indicators.quote[0].close.push(b.c)
        r.indicators.quote[0].volume.push(b.v)
        r.indicators.adjclose[0].adjclose.push(b.a)
    }
    return r
}

//body, 包成來源之回應本文
let body = (r0) => {
    return { chart: { result: [r0], error: null } }
}

//bodyErr, 來源之錯誤回應本文
let bodyErr = (code, description) => {
    return { chart: { result: null, error: { code, description } } }
}


export { TZ, tsLocal, bar, makeResult, body, bodyErr }
