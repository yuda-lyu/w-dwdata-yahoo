import assert from 'assert'
import addDay from 'wsemi/src/addDay.mjs'
import fx from './tools/fixture.mjs'
import { tsLocal, bar, makeResult } from './tools/chartData.mjs'
import { toLocalDay, parseChart } from '../src/parseChart.mjs'


//規格: sgud/rule/rulebook.md 之 W1(日期為交易所當地之交易日)、W2(清理)、W3(還原)、W4(事件)、W5(尚未收盤之當日列)

let RANGE = { timeStart: '2020-01-01', timeEnd: '2020-12-31' }
let KEYS = ['time', 'Open', 'High', 'Low', 'Close', 'Volumn', 'AdjClose', 'OpenAdj', 'HighAdj', 'LowAdj', 'CloseAdj']

//near, 相對誤差內相等
let near = (a, b) => {
    return Math.abs(a - b) <= 1e-9 * Math.abs(b)
}

//chkStats, 來源列數 = 各剔除列數 + 保留列數
let chkStats = (st) => {
    assert.strictEqual(st.total, st.invalid + st.openBar + st.outOfRange + st.duplicate + st.kept)
}

//setAt, 改第i根之某欄
let setAt = (r0, col, i, v) => {
    if (col === 'adj') {
        r0.indicators.adjclose[0].adjclose[i] = v
    }
    else {
        r0.indicators.quote[0][col][i] = v
    }
}

//entry, 自訂一根(單根之回應): day與hm為當地日期與時刻
let entry = (day, hm, b) => {
    return { t: tsLocal(day, hm), b }
}

//build, 由一串自訂根組成回應(依給定之次序)
let build = (es) => {
    let r0 = makeResult(0)
    for (let e of es) {
        r0.timestamp.push(e.t)
        r0.indicators.quote[0].open.push(e.b.o)
        r0.indicators.quote[0].high.push(e.b.h)
        r0.indicators.quote[0].low.push(e.b.l)
        r0.indicators.quote[0].close.push(e.b.c)
        r0.indicators.quote[0].volume.push(e.b.v)
        r0.indicators.adjclose[0].adjclose.push(e.b.a)
    }
    return r0
}


describe('unit-parseChart', function() {

    it('P1 各列之欄位、次序與還原公式(W3): 逐列相異之合成資料', function() {
        //W3: f = AdjClose / Close; OpenAdj = Open * f; HighAdj = High * f; LowAdj = Low * f; CloseAdj = AdjClose
        let r = parseChart(makeResult(5), RANGE)
        assert.strictEqual(r.rows.length, 5)
        for (let k = 0; k < 5; k++) {
            let b = bar(k)
            let row = r.rows[k]
            assert.deepStrictEqual(Object.keys(row), KEYS)
            assert.strictEqual(row.time, `${addDay('2020-01-02', k)}T00:00:00`)
            assert.strictEqual(row.Open, b.o)
            assert.strictEqual(row.High, b.h)
            assert.strictEqual(row.Low, b.l)
            assert.strictEqual(row.Close, b.c)
            assert.strictEqual(row.Volumn, b.v)
            assert.strictEqual(row.AdjClose, b.a)
            assert.strictEqual(row.CloseAdj, b.a)
            assert.ok(near(row.OpenAdj, b.o * b.a / b.c))
            assert.ok(near(row.HighAdj, b.h * b.a / b.c))
            assert.ok(near(row.LowAdj, b.l * b.a / b.c))
        }
        //鑑別力之前提: 各列之各欄互異, 還原係數逐列不同
        for (let k of ['Open', 'High', 'Low', 'Close', 'Volumn', 'AdjClose', 'OpenAdj', 'HighAdj', 'LowAdj']) {
            assert.strictEqual(new Set(r.rows.map((v) => v[k])).size, 5, k)
        }
        assert.strictEqual(new Set(r.rows.map((v) => v.AdjClose / v.Close)).size, 5)
        chkStats(r.stats)
        assert.deepStrictEqual(r.stats, { total: 5, invalid: 0, openBar: 0, outOfRange: 0, duplicate: 0, kept: 5 })
    })

    it('P2 開高低收或還原收盤有缺(null)之日剔除; 成交量缺者以0計並保留(W2)', function() {
        let r0 = makeResult(10)
        setAt(r0, 'open', 1, null)
        setAt(r0, 'high', 2, null)
        setAt(r0, 'low', 3, null)
        setAt(r0, 'close', 4, null)
        setAt(r0, 'adj', 5, null)
        setAt(r0, 'volume', 6, null)
        setAt(r0, 'volume', 8, -0) //負零與負值以+0計
        setAt(r0, 'volume', 9, -5)
        let r = parseChart(r0, RANGE)
        assert.deepStrictEqual(r.rows.map((v) => v.time.slice(0, 10)), [0, 6, 7, 8, 9].map((k) => addDay('2020-01-02', k)))
        assert.strictEqual(r.stats.invalid, 5)
        assert.strictEqual(r.rows[1].Volumn, 0)
        assert.strictEqual(r.rows[2].Volumn, bar(7).v)
        assert.ok(Object.is(r.rows[3].Volumn, 0)) //-0 ⇒ +0
        assert.ok(Object.is(r.rows[4].Volumn, 0))
        chkStats(r.stats)
    })

    it('P3 開高低收或還原收盤非正、非有限數字、非number型別之日剔除(W2)', function() {
        let r0 = makeResult(11)
        setAt(r0, 'open', 1, 0)
        setAt(r0, 'high', 2, -1)
        setAt(r0, 'low', 3, 0)
        setAt(r0, 'close', 4, -2.5)
        setAt(r0, 'adj', 5, 0)
        setAt(r0, 'close', 6, '12') //數字字串不收
        setAt(r0, 'open', 7, NaN)
        setAt(r0, 'high', 8, Infinity)
        setAt(r0, 'adj', 9, -Infinity)
        let r = parseChart(r0, RANGE)
        assert.deepStrictEqual(r.rows.map((v) => v.time.slice(0, 10)), [0, 10].map((k) => addDay('2020-01-02', k)))
        assert.strictEqual(r.stats.invalid, 9)
        chkStats(r.stats)
    })

    it('P4 最高小於最低之日剔除; 最高等於最低(平盤列)保留(W2)', function() {
        let r0 = makeResult(5)
        setAt(r0, 'high', 2, bar(2).l - 1) //最高 < 最低
        setAt(r0, 'open', 3, 77.7)
        setAt(r0, 'high', 3, 77.7)
        setAt(r0, 'low', 3, 77.7)
        setAt(r0, 'close', 3, 77.7)
        setAt(r0, 'adj', 3, 70.07)
        setAt(r0, 'volume', 3, 0)
        let r = parseChart(r0, RANGE)
        assert.deepStrictEqual(r.rows.map((v) => v.time.slice(0, 10)), [0, 1, 3, 4].map((k) => addDay('2020-01-02', k)))
        let flat = r.rows[2]
        assert.deepStrictEqual([flat.Open, flat.High, flat.Low, flat.Close, flat.Volumn], [77.7, 77.7, 77.7, 77.7, 0])
        assert.ok(near(flat.OpenAdj, 70.07) && near(flat.HighAdj, 70.07) && near(flat.LowAdj, 70.07))
        assert.strictEqual(r.stats.invalid, 1)
    })

    it('P5 最高取最高、開盤、收盤之最大, 最低取最低、開盤、收盤之最小(W2)', function() {
        let r0 = makeResult(5)
        let b = (i) => bar(i)
        setAt(r0, 'open', 0, b(0).h + 5) //開盤 > 最高
        setAt(r0, 'close', 1, b(1).h + 6) //收盤 > 最高
        setAt(r0, 'open', 2, b(2).l - 7) //開盤 < 最低
        setAt(r0, 'close', 3, b(3).l - 8) //收盤 < 最低
        let r = parseChart(r0, RANGE)
        assert.strictEqual(r.rows.length, 5)
        assert.strictEqual(r.rows[0].High, b(0).h + 5)
        assert.strictEqual(r.rows[0].Low, b(0).l)
        assert.strictEqual(r.rows[1].High, b(1).h + 6)
        assert.strictEqual(r.rows[2].Low, b(2).l - 7)
        assert.strictEqual(r.rows[3].Low, b(3).l - 8)
        assert.strictEqual(r.rows[4].High, b(4).h)
        assert.strictEqual(r.rows[4].Low, b(4).l)
        //還原之最高與最低依調整後之最高與最低
        assert.ok(near(r.rows[1].HighAdj, (b(1).h + 6) * r.rows[1].AdjClose / r.rows[1].Close))
        assert.ok(near(r.rows[3].LowAdj, (b(3).l - 8) * r.rows[3].AdjClose / r.rows[3].Close))
    })

    it('P6 同一交易日有多筆時依時刻留最後一筆(不依來源次序); 無效之後筆不取代有效之前筆(W2)', function() {
        let D = '2020-01-10'
        let E = '2020-01-13'
        let es = [
            entry(D, '10:30', bar(11)), //D之最晚者(應保留)
            entry(D, '09:30', bar(12)),
            entry(D, '08:30', bar(13)), //來源次序最後, 但時刻最早
            entry(E, '09:30', bar(14)), //E之有效者(應保留)
            entry(E, '11:00', bar(15)), //E之較晚者, 但收盤缺
        ]
        es[4].b = { ...bar(15), c: null }
        let r = parseChart(build(es), RANGE)
        assert.deepStrictEqual(r.rows.map((v) => v.time), [`${D}T00:00:00`, `${E}T00:00:00`])
        assert.strictEqual(r.rows[0].Open, bar(11).o)
        assert.strictEqual(r.rows[0].Volumn, bar(11).v)
        assert.strictEqual(r.rows[1].Open, bar(14).o)
        assert.deepStrictEqual(r.stats, { total: 5, invalid: 1, openBar: 0, outOfRange: 0, duplicate: 2, kept: 2 })
    })

    it('P7 時區換日: 依meta.gmtoffset換算當地交易日, UTC日期不同而當地同日者視為同一日; 正負兩種偏移各跑(W1)', function() {
        for (let tz of [{ gmtoffset: fx.gmtoffset, openHm: fx.openHm, crossHm: fx.crossHm }, fx.tzWest]) {
            let D = '2020-01-15'
            let t1 = tsLocal(D, tz.openHm, tz)
            let t2 = tsLocal(D, tz.crossHm, tz)
            //前提: t2之UTC日期不等於當地日期D
            assert.notStrictEqual(new Date(t2 * 1000).toISOString().slice(0, 10), D, String(tz.gmtoffset))
            assert.strictEqual(toLocalDay(t1, tz.gmtoffset), D)
            assert.strictEqual(toLocalDay(t2, tz.gmtoffset), D)
            let r0 = build([{ t: t1, b: bar(21) }, { t: t2, b: bar(22) }, { t: tsLocal('2020-01-16', tz.openHm, tz), b: bar(23) }])
            r0.meta.gmtoffset = tz.gmtoffset
            let r = parseChart(r0, RANGE)
            assert.deepStrictEqual(r.rows.map((v) => v.time), [`${D}T00:00:00`, '2020-01-16T00:00:00'], String(tz.gmtoffset))
            //同日兩筆留時刻較晚者
            let last = t1 > t2 ? bar(21) : bar(22)
            assert.strictEqual(r.rows[0].Open, last.o)
            assert.strictEqual(r.stats.duplicate, 1)
        }
    })

    it('P8 meta.gmtoffset須為有限之number, 否則以0計(W1): 不轉換數字字串與物件(物件之valueOf與toString不被執行)', function() {
        //2020-01-02T03:00:00Z: 以0計為01-02, 若誤依-18000換算則為01-01
        let t = Date.parse('2020-01-02T03:00:00Z') / 1000
        let r0 = makeResult(1)
        r0.timestamp = [t]
        let called = 0
        let evil = {
            valueOf: () => {
                called++
                return -18000
            },
            toString: () => {
                called++
                return '-18000'
            },
        }
        for (let v of [undefined, null, 'x', NaN, Infinity, -Infinity, '-18000', true, [-18000], evil, { valueOf: 0, toString: 0 }, 64801, -64801, 1e9, -1e9]) {
            r0.meta.gmtoffset = v
            let r = parseChart(r0, RANGE)
            assert.deepStrictEqual(r.rows.map((x) => x.time), ['2020-01-02T00:00:00'], String(typeof v))
            assert.strictEqual(r.meta.gmtoffset, 0)
        }
        assert.strictEqual(called, 0)
        delete r0.meta.gmtoffset
        assert.strictEqual(parseChart(r0, RANGE).rows[0].time, '2020-01-02T00:00:00')
        r0.meta.gmtoffset = -18000
        assert.strictEqual(parseChart(r0, RANGE).rows[0].time, '2020-01-01T00:00:00')
        assert.strictEqual(parseChart(r0, RANGE).meta.gmtoffset, -18000)
        //±18小時之界線(含)
        r0.meta.gmtoffset = -64800
        assert.deepStrictEqual([parseChart(r0, RANGE).rows[0].time, parseChart(r0, RANGE).meta.gmtoffset], ['2020-01-01T00:00:00', -64800])
        r0.meta.gmtoffset = 64800
        assert.deepStrictEqual([parseChart(r0, RANGE).rows[0].time, parseChart(r0, RANGE).meta.gmtoffset], ['2020-01-02T00:00:00', 64800])
    })

    it('P9 來源之時刻非遞增時, 輸出之日期嚴格遞增(W2)', function() {
        let r0 = makeResult(8)
        let order = [5, 0, 7, 2, 6, 1, 4, 3]
        let r1 = makeResult(8)
        r1.timestamp = order.map((k) => r0.timestamp[k])
        for (let col of ['open', 'high', 'low', 'close', 'volume']) {
            r1.indicators.quote[0][col] = order.map((k) => r0.indicators.quote[0][col][k])
        }
        r1.indicators.adjclose[0].adjclose = order.map((k) => r0.indicators.adjclose[0].adjclose[k])
        let r = parseChart(r1, RANGE)
        assert.deepStrictEqual(r.rows, parseChart(r0, RANGE).rows)
        for (let k = 1; k < r.rows.length; k++) {
            assert.ok(r.rows[k].time > r.rows[k - 1].time)
        }
    })

    it('P10 只留當地日期在[timeStart, timeEnd]內者(含兩端), 其餘計入outOfRange', function() {
        let r = parseChart(makeResult(10), { timeStart: '2020-01-04', timeEnd: '2020-01-08' })
        assert.deepStrictEqual(r.rows.map((v) => v.time.slice(0, 10)), ['2020-01-04', '2020-01-05', '2020-01-06', '2020-01-07', '2020-01-08'])
        assert.strictEqual(r.stats.outOfRange, 5)
        chkStats(r.stats)
        //起迄同一日
        let r1 = parseChart(makeResult(10), { timeStart: '2020-01-06', timeEnd: '2020-01-06' })
        assert.deepStrictEqual(r1.rows.map((v) => v.time.slice(0, 10)), ['2020-01-06'])
        assert.strictEqual(r1.rows[0].Open, bar(4).o)
    })

    it('P11 來源無還原收盤陣列時還原收盤取收盤(W3)', function() {
        for (let adjclose of [undefined, [], [{}], [{ adjclose: 'x' }]]) {
            let r0 = makeResult(3)
            if (adjclose === undefined) {
                delete r0.indicators.adjclose
            }
            else {
                r0.indicators.adjclose = adjclose
            }
            let r = parseChart(r0, RANGE)
            assert.strictEqual(r.rows.length, 3)
            for (let k = 0; k < 3; k++) {
                let b = bar(k)
                assert.strictEqual(r.rows[k].AdjClose, b.c)
                assert.strictEqual(r.rows[k].CloseAdj, b.c)
                assert.strictEqual(r.rows[k].OpenAdj, b.o)
                assert.strictEqual(r.rows[k].HighAdj, b.h)
                assert.strictEqual(r.rows[k].LowAdj, b.l)
            }
        }
    })

    it('P12 除權息與分割事件: 期間內者依日期排序, 無效者剔除, 比例由分子與分母組成(W4)', function() {
        let r0 = makeResult(3)
        let t = (d) => tsLocal(d)
        r0.events = {
            dividends: {
                [t('2020-01-09')]: { amount: 0.6, date: t('2020-01-09') },
                [t('2020-01-03')]: { amount: 0.25, date: t('2020-01-03') },
                [t('2020-01-05')]: { amount: 0, date: t('2020-01-05') }, //金額非正
                [t('2021-02-20')]: { amount: 0.9, date: t('2021-02-20') }, //期間外
                [t('2019-12-30')]: { amount: 0.7, date: t('2019-12-30') }, //期間外
                [t('2020-01-07')]: 'x', //非物件
            },
            splits: {
                [t('2020-01-08')]: { date: t('2020-01-08'), numerator: 1, denominator: 10, splitRatio: '1:10' },
                [t('2020-01-04')]: { date: t('2020-01-04'), numerator: 4, denominator: 1, splitRatio: 'x:y' }, //以分子分母組成
                [t('2020-01-06')]: { date: t('2020-01-06'), numerator: 0, denominator: 1 }, //無效
                [t('2020-01-07')]: { date: t('2020-01-07'), numerator: 2 }, //無分母
            },
        }
        let r = parseChart(r0, RANGE)
        assert.deepStrictEqual(r.dividends, [{ date: '2020-01-03', amount: 0.25 }, { date: '2020-01-09', amount: 0.6 }])
        assert.deepStrictEqual(r.splits, [
            { date: '2020-01-04', numerator: 4, denominator: 1, splitRatio: '4:1' },
            { date: '2020-01-08', numerator: 1, denominator: 10, splitRatio: '1:10' },
        ])
        //無events
        let r1 = parseChart(makeResult(3), RANGE)
        assert.deepStrictEqual([r1.dividends, r1.splits], [[], []])
        //事件之日期缺date欄時取鍵
        let r2 = makeResult(3)
        r2.events = { dividends: { [t('2020-01-04')]: { amount: 1.5 } } }
        assert.deepStrictEqual(parseChart(r2, RANGE).dividends, [{ date: '2020-01-04', amount: 1.5 }])
        //鍵之次序與日期之次序不同者(整數鍵依數值遞增列舉, 上例之鍵次序恰同日期次序, 不足以驗排序): 依日期排序
        let r3 = makeResult(3)
        r3.events = {
            dividends: { 1: { amount: 1.5, date: t('2020-01-09') }, 2: { amount: 2.5, date: t('2020-01-03') }, 3: { amount: 3.5, date: t('2020-01-06') } },
            splits: { 1: { date: t('2020-01-09'), numerator: 2, denominator: 1 }, 2: { date: t('2020-01-03'), numerator: 3, denominator: 1 } },
        }
        let r3o = parseChart(r3, RANGE)
        assert.deepStrictEqual(r3o.dividends.map((v) => [v.date, v.amount]), [['2020-01-03', 2.5], ['2020-01-06', 3.5], ['2020-01-09', 1.5]])
        assert.deepStrictEqual(r3o.splits.map((v) => v.date), ['2020-01-03', '2020-01-09'])
    })

    it('P13 尚未收盤之當日列預設剔除(W5): 依現在、交易時段之起迄與useOpenBar', function() {
        let S = tsLocal('2020-01-09') //本時段之起
        let E = S + 6.5 * 3600 //本時段之迄
        let mk = () => {
            let r0 = makeResult(3, { start: '2020-01-07' }) //01-07、01-08、01-09; 01-09之時刻等於S
            r0.meta.currentTradingPeriod = { regular: { start: S, end: E } }
            return r0
        }
        let days = (r) => r.rows.map((v) => v.time.slice(0, 10))
        //盤中: 當日列剔除
        let r = parseChart(mk(), { ...RANGE, nowSec: S + 3600 })
        assert.deepStrictEqual(days(r), ['2020-01-07', '2020-01-08'])
        assert.strictEqual(r.stats.openBar, 1)
        chkStats(r.stats)
        //剛好迄: 已收盤(now不早於end)
        assert.deepStrictEqual(days(parseChart(mk(), { ...RANGE, nowSec: E })), ['2020-01-07', '2020-01-08', '2020-01-09'])
        //已收盤
        assert.deepStrictEqual(days(parseChart(mk(), { ...RANGE, nowSec: E + 7200 })), ['2020-01-07', '2020-01-08', '2020-01-09'])
        //盤前(時段尚未開始): 前一日列(時刻早於起)保留, 時刻不早於起者剔除
        assert.deepStrictEqual(days(parseChart(mk(), { ...RANGE, nowSec: S - 7200 })), ['2020-01-07', '2020-01-08'])
        //useOpenBar
        assert.deepStrictEqual(days(parseChart(mk(), { ...RANGE, nowSec: S + 3600, useOpenBar: true })), ['2020-01-07', '2020-01-08', '2020-01-09'])
        //useOpenBar非true者(含其他值)皆視為未啟用
        assert.deepStrictEqual(days(parseChart(mk(), { ...RANGE, nowSec: S + 3600, useOpenBar: 'true' })), ['2020-01-07', '2020-01-08'])
        //無交易時段資訊或無現在之時刻: 不剔除
        let r0 = mk()
        delete r0.meta.currentTradingPeriod
        assert.strictEqual(parseChart(r0, { ...RANGE, nowSec: S + 3600 }).rows.length, 3)
        assert.strictEqual(parseChart(mk(), { ...RANGE }).rows.length, 3)
    })

    it('P14 無資料或欄位殘缺之回應不拋錯: 空之timestamp、缺欄、欄位短於timestamp', function() {
        for (let r0 of [{}, { meta: {} }, { meta: {}, indicators: { quote: [{}], adjclose: [{}] } }, { meta: {}, timestamp: [], indicators: { quote: [], adjclose: [] } }, { meta: {}, timestamp: 'x' }]) {
            let r = parseChart(r0, RANGE)
            assert.deepStrictEqual([r.rows, r.dividends, r.splits], [[], [], []])
            assert.strictEqual(r.stats.total, 0)
        }
        //欄位短於timestamp: 缺之根視為缺值而剔除
        let r1 = makeResult(5)
        for (let col of ['open', 'high', 'low', 'close', 'volume']) {
            r1.indicators.quote[0][col] = r1.indicators.quote[0][col].slice(0, 3)
        }
        let r = parseChart(r1, RANGE)
        assert.strictEqual(r.rows.length, 3)
        assert.strictEqual(r.stats.invalid, 2)
        //timestamp中之非數字
        let r2 = makeResult(4)
        r2.timestamp[1] = null
        r2.timestamp[2] = 'x'
        assert.strictEqual(parseChart(r2, RANGE).rows.length, 2)
    })

    it('P15 meta之幣別與交易所時區', function() {
        let r = parseChart(makeResult(1), RANGE)
        assert.deepStrictEqual(r.meta, { currency: fx.currency, exchangeTimezoneName: fx.tzName, gmtoffset: fx.gmtoffset })
        let r0 = makeResult(1)
        r0.meta = { gmtoffset: 3600, currency: '', exchangeTimezoneName: 5 }
        assert.deepStrictEqual(parseChart(r0, RANGE).meta, { currency: null, exchangeTimezoneName: null, gmtoffset: 3600 })
    })

    it('P16 toLocalDay: 偏移換算、非數字與超出範圍', function() {
        assert.strictEqual(toLocalDay(Date.parse('2020-01-02T03:00:00Z') / 1000, 0), '2020-01-02')
        assert.strictEqual(toLocalDay(Date.parse('2020-01-02T03:00:00Z') / 1000, -18000), '2020-01-01')
        assert.strictEqual(toLocalDay(Date.parse('2020-01-02T20:00:00Z') / 1000, 28800), '2020-01-03')
        assert.strictEqual(toLocalDay(0, 0), '1970-01-01')
        assert.strictEqual(toLocalDay(-86400, 0), '1969-12-31')
        for (let v of [null, undefined, 'x', NaN, Infinity, {}, 1e15, -1e15]) {
            assert.strictEqual(toLocalDay(v, 0), null)
        }
        assert.strictEqual(toLocalDay(1, NaN), null)
    })

    it('P17 還原值溢位或下溢之列剔除(計入invalid), 不取代同日之有效列(W2、W3)', function() {
        //前提: 收盤極小而還原收盤極大時, 各價乘以還原係數溢位為Infinity; 反之下溢為0
        assert.strictEqual(1e-10 * (1e300 / 1e-10), Infinity)
        assert.strictEqual(1e-20 * (1e-300 / 1e10), 0)
        assert.ok(1e10 * (1e-300 / 1e10) > 0) //下溢之列只有LowAdj為0
        let D = '2020-01-10'
        let es = [
            entry(D, '09:30', bar(31)), //D之有效者(應保留)
            entry(D, '11:00', { o: 1e-10, h: 2e-10, l: 1e-10, c: 1e-10, v: 5, a: 1e300 }), //較晚而溢位
            entry('2020-01-11', '09:30', { o: 1e10, h: 2e10, l: 1e-20, c: 1e10, v: 5, a: 1e-300 }), //LowAdj下溢
            entry('2020-01-12', '09:30', bar(32)),
        ]
        let r = parseChart(build(es), RANGE)
        assert.deepStrictEqual(r.rows.map((v) => v.time), [`${D}T00:00:00`, '2020-01-12T00:00:00'])
        assert.strictEqual(r.rows[0].Open, bar(31).o)
        assert.deepStrictEqual(r.stats, { total: 4, invalid: 2, openBar: 0, outOfRange: 0, duplicate: 0, kept: 2 })
        for (let row of r.rows) {
            for (let k of ['OpenAdj', 'HighAdj', 'LowAdj', 'CloseAdj']) {
                assert.ok(Number.isFinite(row[k]) && row[k] > 0, k)
            }
        }
    })

    it('P18 只有事件而無日線之回應: rows為空、事件照取(W4、W11)', function() {
        let r0 = makeResult(0)
        r0.events = {
            dividends: { [tsLocal('2020-01-08')]: { amount: 0.4, date: tsLocal('2020-01-08') } },
            splits: { [tsLocal('2020-01-09')]: { date: tsLocal('2020-01-09'), numerator: 2, denominator: 1 } },
        }
        let r = parseChart(r0, RANGE)
        assert.deepStrictEqual(r.rows, [])
        assert.deepStrictEqual(r.dividends, [{ date: '2020-01-08', amount: 0.4 }])
        assert.deepStrictEqual(r.splits, [{ date: '2020-01-09', numerator: 2, denominator: 1, splitRatio: '2:1' }])
        assert.strictEqual(r.stats.total, 0)
    })

    it('P19 負偏移之時區: 夾具之日期與還原同正偏移(W1、W3)', function() {
        let r = parseChart(makeResult(4, { tz: fx.tzWest }), RANGE)
        assert.deepStrictEqual(r.rows.map((v) => v.time.slice(0, 10)), ['2020-01-02', '2020-01-03', '2020-01-04', '2020-01-05'])
        assert.strictEqual(r.meta.gmtoffset, fx.tzWest.gmtoffset)
        assert.strictEqual(r.rows[3].Close, bar(3).c)
    })

    it('P20 事件缺date而以鍵換算日期: 只收十進位整數字串之鍵(含1970年以前之負數), 其餘之鍵略過該筆(W4)', function() {
        let range = { timeStart: '1900-01-01', timeEnd: '2026-12-31' }
        let of = (events) => {
            let r0 = makeResult(0)
            r0.meta.gmtoffset = 0
            r0.events = events
            return parseChart(r0, range)
        }
        //可換算之鍵
        let goods = [['0', '1970-01-01'], ['1577977200', '2020-01-02'], ['-252322200', '1962-01-02'], ['-1', '1969-12-31']]
        for (let [k, date] of goods) {
            let r = of({ dividends: { [k]: { amount: 1.5 } }, splits: { [k]: { numerator: 2, denominator: 1 } } })
            assert.deepStrictEqual(r.dividends, [{ date, amount: 1.5 }], k)
            assert.deepStrictEqual(r.splits, [{ date, numerator: 2, denominator: 1, splitRatio: '2:1' }], k)
        }
        //不可換算之鍵: 該筆略過, 不影響他筆
        for (let k of ['', '   ', '0x10', '0b11', ' 16 ', '16\n', '+16', '1e3', '16.5', '16.', '.5', '1_000', '-', '--5', 'Infinity', 'abc', String.fromCharCode(0xff11, 0xff16)]) {
            let r = of({ dividends: { [k]: { amount: 1.5 }, 86400: { amount: 2.5 } }, splits: { [k]: { numerator: 2, denominator: 1 } } })
            assert.deepStrictEqual(r.dividends, [{ date: '1970-01-02', amount: 2.5 }], JSON.stringify(k))
            assert.deepStrictEqual(r.splits, [], JSON.stringify(k))
            //有date者不看鍵
            assert.deepStrictEqual(of({ dividends: { [k]: { amount: 1.5, date: 1577977200 } } }).dividends, [{ date: '2020-01-02', amount: 1.5 }], JSON.stringify(k))
        }
    })

})
