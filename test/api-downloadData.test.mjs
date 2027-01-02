import assert from 'assert'
import { USER_AGENT } from '../src/requestChart.mjs'
import { downloadDataDetail, ENDPOINT } from '../src/downloadData.mjs'
import createDwdata, { checkMarket, readDownload } from '../src/createDwdata.mjs'
import fx from './tools/fixture.mjs'
import createFakeServer from './tools/fakeServer.mjs'
import { setClock, restoreClock, waitUntil } from './tools/fakeClock.mjs'
import { tsLocal, bar, makeResult, body, bodyErr } from './tools/chartData.mjs'


//規格: sgud/rule/rulebook.md 之 W1~W5(日線之整理)、W7、W8(請求與分類)、W9(選項之檢測)、W11(downloadData之回傳與錯誤語意)、W15(opt與快照)、W16(endpoint)、W19(遠端字串之log)

let { downloadData } = createDwdata(fx.market)
let M = checkMarket(fx.market)

//downloadDataDetail, 經入口之檢測與快照後取細節(同downloadData之內部)
let detailOf = (symbol, timeStart, timeEnd, opt) => downloadDataDetail(readDownload(M, symbol, timeStart, timeEnd, opt))

let server = null
let c = null //假時鐘與其事件(tools/fakeClock.mjs)
let logReal = console.log

//o, 指向假伺服器之選項(不節制)
let o = (x = {}) => ({ endpoint: server.url, timeInterval: 0, ...x, onTrace: c.trace(x.onTrace) })

//captureLog, 擷取console.log之輸出
let captureLog = async (fn) => {
    let ls = []
    console.log = (...args) => ls.push(args.map((v) => String(v)).join(' '))
    try {
        let r = await fn()
        return { r, ls }
    }
    finally {
        console.log = logReal
    }
}

//rejected, 取得reject之錯誤
let rejected = async (p) => {
    try {
        await p
    }
    catch (err) {
        return err
    }
    assert.fail('Missing expected rejection')
}

let ok200 = (r0) => ({ status: 200, body: body(r0) })


describe('api-downloadData', function() {

    before(async function() {
        server = await createFakeServer()
    })

    beforeEach(function() {
        server.reset()
        c = setClock()
        console.log = logReal
    })

    afterEach(function() {
        console.log = logReal
    })

    after(async function() {
        restoreClock()
        console.log = logReal
        await server.close()
    })

    it('D1 請求之網址: 代號段、period1(起日前1天)、period2(迄日後2天)、interval與events; 回傳期間內(含兩端)之各列', async function() {
        //W11: 以當地日期篩選, 請求之期間前後放寬
        server.push(ok200(makeResult(45, { start: '2019-12-20' })))
        let rows = await downloadData(fx.symbol, '2020-01-02', '2020-01-31', o())
        let p1 = Date.parse('2020-01-02T00:00:00Z') / 1000 - 86400
        let p2 = Date.parse('2020-01-31T00:00:00Z') / 1000 + 2 * 86400
        assert.strictEqual(server.reqs().length, 1)
        assert.strictEqual(server.reqs()[0].url, `/v8/finance/chart/${fx.code}?period1=${p1}&period2=${p2}&interval=1d&events=div%2Csplits`)
        assert.strictEqual(rows.length, 30)
        assert.strictEqual(rows[0].time, '2020-01-02T00:00:00')
        assert.strictEqual(rows[29].time, '2020-01-31T00:00:00')
        assert.strictEqual(rows[0].Open, bar(13).o) //2020-01-02為2019-12-20後第13天
        assert.strictEqual(rows[29].Close, bar(42).c)
        assert.strictEqual(server.reqs()[0].headers['user-agent'], USER_AGENT)
    })

    it('D2 代號轉為來源所用之代號再編碼放入網址', async function() {
        //W21: 經市場描述之normalizeSymbol
        for (let [s, seg] of fx.urlCases) {
            server.reset()
            server.push(ok200(makeResult(2)))
            await downloadData(s, '2020-01-02', '2020-01-03', o())
            assert.ok(server.reqs()[0].url.startsWith(`/v8/finance/chart/${seg}?period1=`), `${s} -> ${server.reqs()[0].url}`)
        }
    })

    it('D3 useEvents: 預設回傳陣列; 為true時回傳 { rows, dividends, splits }, 事件限期間內並依日期排序', async function() {
        //W4, W11
        let r0 = makeResult(10)
        r0.events = {
            dividends: { [tsLocal('2020-01-08')]: { amount: 0.77, date: tsLocal('2020-01-08') }, [tsLocal('2019-11-01')]: { amount: 0.5, date: tsLocal('2019-11-01') } },
            splits: { [tsLocal('2020-01-05')]: { date: tsLocal('2020-01-05'), numerator: 4, denominator: 1, splitRatio: '4:1' } },
        }
        server.push(ok200(r0), ok200(r0))
        let a = await downloadData(fx.symbol, '2020-01-02', '2020-01-11', o())
        assert.ok(Array.isArray(a))
        let b = await downloadData(fx.symbol, '2020-01-02', '2020-01-11', o({ useEvents: true }))
        assert.deepStrictEqual(Object.keys(b), ['rows', 'dividends', 'splits'])
        assert.deepStrictEqual(b.rows, a)
        assert.deepStrictEqual(b.dividends, [{ date: '2020-01-08', amount: 0.77 }])
        assert.deepStrictEqual(b.splits, [{ date: '2020-01-05', numerator: 4, denominator: 1, splitRatio: '4:1' }])
        //useEvents明給false同預設
        server.push(ok200(r0))
        assert.ok(Array.isArray(await downloadData(fx.symbol, '2020-01-02', '2020-01-11', o({ useEvents: false }))))
    })

    it('D4 無資料回[](不是undefined): 週末或假日(無timestamp)、404(無此代號)、400之期間無資料、全部列皆無效', async function() {
        //W11: 無資料回[]
        let empties = [
            { status: 200, body: body({ meta: makeResult(1).meta, indicators: { quote: [{}], adjclose: [{}] } }) },
            { status: 404, body: bodyErr('Not Found', 'No data found, symbol may be delisted') },
            { status: 404, body: '<html>nf</html>' },
            { status: 400, body: bodyErr('Bad Request', 'Data doesn\'t exist for startDate = 1, endDate = 2') },
            { status: 200, body: bodyErr('Not Found', 'x') },
        ]
        let bad = makeResult(3)
        bad.indicators.quote[0].close = [null, 0, -1]
        empties.push(ok200(bad))
        for (let e of empties) {
            server.reset()
            server.push(e)
            let r = await downloadData(fx.symbol, '2020-01-02', '2020-01-31', o())
            assert.deepStrictEqual(r, [], JSON.stringify(e.body).slice(0, 50))
            assert.strictEqual(server.reqs().length, 1) //不重試
            assert.deepStrictEqual(c.waits(), [])
            //useEvents
            server.reset()
            server.push(e)
            let r1 = await downloadData(fx.symbol, '2020-01-02', '2020-01-31', o({ useEvents: true }))
            assert.deepStrictEqual(r1, { rows: [], dividends: [], splits: [] })
        }
    })

    it('D5 請求失敗(重試後仍失敗、回應不合格式、被拒)回undefined並印出原因', async function() {
        //W11: 失敗回undefined(與無資料之[]分開)
        let cases = [
            [[{ status: 500, body: 'a' }, { status: 500, body: 'b' }, { status: 500, body: 'c' }, { status: 503, body: 'd' }], 4, 'httpError'],
            [[{ status: 400, body: bodyErr('Bad Request', 'Invalid input') }], 1, 'badRequest'],
            [[{ status: 200, body: '<html>x</html>' }, { status: 200, body: '<html>x</html>' }, { status: 200, body: '<html>x</html>' }, { status: 200, body: '<html>x</html>' }], 4, 'invalidResponse'],
            [[{ status: 429, body: 'x', headers: { 'Retry-After': '61' } }], 1, 'rateLimited'],
            [[{ status: 403, body: 'a' }, { status: 403, body: 'b' }, { status: 403, body: 'c' }, { status: 403, body: 'd' }], 4, 'blocked'],
            [[{ status: 401, body: 'x' }], 1, 'httpError'],
            [[{ status: 200, partial: '{', headers: { 'Content-Length': String(64 * 1024 * 1024 + 1) } }], 1, 'tooLarge'], //本體超過上限: 不重試
        ]
        for (let [script, n, kind] of cases) {
            server.reset()
            c = setClock() //前一格之停抓不影響本格
            server.push(...script)
            let { r, ls } = await captureLog(() => downloadData(fx.symbol, '2020-01-02', '2020-01-31', o()))
            assert.strictEqual(r, undefined, kind)
            assert.strictEqual(server.reqs().length, n, kind)
            assert.ok(ls.some((l) => l.startsWith(`can not get data for symbol[${fx.code}] kind[${kind}]`)), `${kind}: ${ls.join(' | ')}`)
        }
        //useEvents亦為undefined
        server.reset()
        server.push({ status: 400, body: 'x' })
        let { r: r1 } = await captureLog(() => downloadData(fx.symbol, '2020-01-02', '2020-01-31', o({ useEvents: true })))
        assert.strictEqual(r1, undefined)
        //逾時
        server.reset()
        server.push({ hang: true })
        let { r: r2, ls } = await captureLog(async () => {
            let p = downloadData(fx.symbol, '2020-01-02', '2020-01-31', o({ timeRequest: 200, retryTimes: 0 }))
            await waitUntil(() => server.reqs().length === 1)
            c.clock.advance(200)
            return p
        })
        assert.strictEqual(r2, undefined)
        assert.ok(ls[0].startsWith(`can not get data for symbol[${fx.code}] kind[timeout] status[null]`), ls[0])
        server.end()
    })

    it('D6 必須參數與決定資料口徑之選項無效即拋(先於任何連網、訊息固定且不帶輸入值)', async function() {
        //W9, W11
        let ck = async (args, msg) => {
            let err = await rejected(downloadData(...args))
            assert.strictEqual(err.message, msg)
            assert.strictEqual(server.reqs().length, 0)
        }
        for (let s of [fx.badSymbol, '', null, undefined, 5, {}, 'SECRET/x?y']) {
            await ck([s, '2020-01-02', '2020-01-03', o()], fx.MSG_TEST_SYMBOL)
        }
        for (let t of ['2020-1-1', '2020-02-30', '20200101', '', null, undefined, 5, 'x', '2020-01-01T00:00:00', '2020-13-01']) {
            await ck([fx.symbol, t, '2020-01-03', o()], 'invalid timeStart: must be a date string YYYY-MM-DD')
            await ck([fx.symbol, '2020-01-02', t, o()], 'invalid timeEnd: must be a date string YYYY-MM-DD')
        }
        await ck([fx.symbol, '2020-01-04', '2020-01-03', o()], 'invalid timeEnd: must be a date string YYYY-MM-DD not earlier than timeStart')
        assert.strictEqual(server.reqs().length, 0)
        //選項
        for (let e of ['ftp://x/', '', 5, 'not a url', {}, true, 'localhost:80']) {
            await ck([fx.symbol, '2020-01-02', '2020-01-03', o({ endpoint: e })], 'invalid opt.endpoint: must be an http or https URL without credentials, query, fragment or spaces')
        }
        for (let v of ['yes', 1, 0, {}, []]) {
            await ck([fx.symbol, '2020-01-02', '2020-01-03', o({ useEvents: v })], 'invalid opt.useEvents: must be a boolean')
            await ck([fx.symbol, '2020-01-02', '2020-01-03', o({ useOpenBar: v })], 'invalid opt.useOpenBar: must be a boolean')
        }
        //市場專屬之嚴格鍵
        await ck([fx.symbol, '2020-01-02', '2020-01-03', o({ board: 'TC' })], 'invalid opt.board: must be one of \'TA\', \'TB\'')
        //檢測之次序: 代號先於期間, 期間先於嚴格鍵
        await ck([fx.badSymbol, 'x', '2020-01-03', o({ endpoint: 'x' })], fx.MSG_TEST_SYMBOL)
        await ck([fx.symbol, 'x', '2020-01-03', o({ endpoint: 'x' })], 'invalid timeStart: must be a date string YYYY-MM-DD')
        //起迄同一日合法
        server.push(ok200(makeResult(2)))
        let r = await downloadData(fx.symbol, '2020-01-02', '2020-01-02', o())
        assert.deepStrictEqual(r.map((v) => v.time), ['2020-01-02T00:00:00'])
        assert.strictEqual(server.reqs().length, 1)
    })

    it('D7 執行參數無效改用預設(不拋): retryTimes、timeRetry、timeRetryMax、timeRequest、timeInterval、userAgent、useShowLog', async function() {
        //W9
        server.push({ status: 500, body: 'a' }, { status: 500, body: 'b' }, { status: 500, body: 'c' }, ok200(makeResult(2)))
        let { r, ls } = await captureLog(() => downloadData(fx.symbol, '2020-01-02', '2020-01-03', o({ retryTimes: -1, timeRetry: 'x', timeRetryMax: 1.5, timeRequest: 0, userAgent: '', useShowLog: 'yes', timeInterval: 0 })))
        assert.strictEqual(r.length, 2)
        assert.deepStrictEqual(c.waits(), [1000, 3000, 9000])
        assert.strictEqual(server.reqs()[0].headers['user-agent'], USER_AGENT)
        assert.deepStrictEqual(ls, []) //useShowLog無效 ⇒ 預設false, 不印
        //timeInterval無效(負數)改用預設700: 兩次請求之第2次節制等待700
        server.reset()
        c = setClock()
        server.push(ok200(makeResult(2)), ok200(makeResult(2)))
        for (let k = 0; k < 2; k++) {
            await downloadData(fx.symbol, '2020-01-02', '2020-01-03', o({ timeInterval: -1 }))
        }
        assert.deepStrictEqual(c.of('gate').map((e) => e.ms), [700])
        //數字字串轉為數值
        server.reset()
        c = setClock()
        server.push({ status: 500, body: 'a' }, ok200(makeResult(2)))
        await downloadData(fx.symbol, '2020-01-02', '2020-01-03', o({ retryTimes: '1', timeRetry: ' 20 ' }))
        assert.deepStrictEqual(c.waits(), [20])
        //指定userAgent
        server.reset()
        server.push(ok200(makeResult(2)))
        await downloadData(fx.symbol, '2020-01-02', '2020-01-03', o({ userAgent: 'agent-x/2' }))
        assert.strictEqual(server.reqs()[0].headers['user-agent'], 'agent-x/2')
    })

    it('D8 readDownload: opt未給(undefined、null、{})時全為預設; opt非物件或不可讀即拋(不連網); 預設之網址與User-Agent', async function() {
        //主控裁示乙: opt本身不可讀或非一般物件即拒(原型: 視為未給)
        for (let opt of [undefined, null, {}]) {
            let r = readDownload(M, fx.symbol, '2020-01-02', '2020-01-03', opt)
            assert.ok(Object.isFrozen(r))
            assert.deepStrictEqual({ ...r }, {
                code: fx.code,
                timeStart: '2020-01-02',
                timeEnd: '2020-01-03',
                endpoint: ENDPOINT,
                useEvents: false,
                useOpenBar: false,
                userAgent: USER_AGENT,
                useShowLog: false,
                fo: { retryTimes: 3, timeRetry: 1000, timeRetryMax: 60000, timeRequest: 30000, timeInterval: 700 },
                onTrace: null,
            })
        }
        let p = Proxy.revocable({}, {})
        p.revoke()
        for (let opt of [5, 'x', true, p.proxy, [], () => {}]) {
            let err = await rejected(downloadData(fx.symbol, '2020-01-02', '2020-01-03', opt))
            assert.strictEqual(err.message, 'invalid opt: must be a readable object')
        }
        assert.strictEqual(server.reqs().length, 0)
        assert.strictEqual(ENDPOINT, 'https://query1.finance.yahoo.com/v8/finance/chart/')
        assert.strictEqual(USER_AGENT, 'Mozilla/5.0')
        //endpoint之使用值: 解析後之來源加路徑, 補結尾之斜線
        assert.strictEqual(readDownload(M, fx.symbol, '2020-01-02', '2020-01-03', { endpoint: 'http://127.0.0.1:1/x' }).endpoint, 'http://127.0.0.1:1/x/')
        assert.strictEqual(readDownload(M, fx.symbol, '2020-01-02', '2020-01-03', { endpoint: 'https://a.b/c/' }).endpoint, 'https://a.b/c/')
        assert.strictEqual(readDownload(M, fx.symbol, '2020-01-02', '2020-01-03', { endpoint: 'HTTPS://A.B:443/x/../c' }).endpoint, 'https://a.b/c/') //原字串與使用之值不同
    })

    it('D9 尚未收盤之當日列: 盤中預設剔除, useOpenBar為true時保留, 收盤後保留(W5)', async function() {
        let S = tsLocal('2020-01-09')
        let E = S + 6.5 * 3600
        let mk = () => {
            let r0 = makeResult(3, { start: '2020-01-07' }) //01-07、01-08、01-09
            r0.meta.currentTradingPeriod = { regular: { start: S, end: E } }
            return r0
        }
        c = setClock((S + 3600) * 1000) //盤中
        server.push(ok200(mk()), ok200(mk()), ok200(mk()))
        let a = await downloadData(fx.symbol, '2020-01-07', '2020-01-09', o())
        assert.deepStrictEqual(a.map((v) => v.time.slice(0, 10)), ['2020-01-07', '2020-01-08'])
        let b = await downloadData(fx.symbol, '2020-01-07', '2020-01-09', o({ useOpenBar: true }))
        assert.strictEqual(b.length, 3)
        c = setClock((E + 60) * 1000) //收盤後
        let d = await downloadData(fx.symbol, '2020-01-07', '2020-01-09', o())
        assert.strictEqual(d.length, 3)
    })

    it('D10 期間之邊界: 迄日早於1900年不送出請求而回[]; 起日早於1900年之period1夾在1900-01-01; 迄日過遠之period2夾在上限', async function() {
        //W11
        let d = await detailOf(fx.symbol, '1800-01-01', '1899-01-01', o())
        assert.deepStrictEqual([d.result, d.kind, d.attempts, server.reqs().length], [[], 'noData', 0, 0])
        //邊界: 迄日 + 2天 恰等於1900-01-01(夾位後period1與period2相等)不送出請求; 再晚1天則送出
        let d1 = await detailOf(fx.symbol, '1800-01-01', '1899-12-30', o())
        assert.deepStrictEqual([d1.result, d1.kind, d1.attempts, server.reqs().length], [[], 'noData', 0, 0])
        server.push(ok200(makeResult(2)))
        let d2 = await detailOf(fx.symbol, '1800-01-01', '1899-12-31', o())
        assert.deepStrictEqual([d2.attempts, server.reqs().length], [1, 1])
        assert.ok(server.reqs()[0].url.includes('period1=-2208988800&period2=-2208902400&'), server.reqs()[0].url)
        server.reset()
        server.push(ok200(makeResult(2)), ok200(makeResult(2)))
        await downloadData(fx.symbol, '1800-01-01', '2020-01-03', o())
        assert.ok(server.reqs()[0].url.includes('period1=-2208988800&'), server.reqs()[0].url)
        await downloadData(fx.symbol, '2020-01-02', '9999-12-31', o())
        assert.ok(server.reqs()[1].url.includes('period2=9999999999&'), server.reqs()[1].url)
        assert.ok(server.reqs()[1].url.includes('period1=1577836800&'), server.reqs()[1].url) //2020-01-02 - 1天
    })

    it('D11 downloadDataDetail: 回傳細節(代號、kind、attempts、halted、stats)', async function() {
        server.push({ status: 500, body: 'x' }, ok200(makeResult(5)))
        let d = await detailOf(fx.symbol, '2020-01-03', '2020-01-05', o())
        assert.deepStrictEqual([d.code, d.kind, d.httpStatus, d.attempts, d.halted], [fx.code, 'ok', 200, 2, false])
        assert.deepStrictEqual(d.stats, { total: 5, invalid: 0, openBar: 0, outOfRange: 2, duplicate: 0, kept: 3 })
        assert.strictEqual(d.rows.length, 3)
        assert.strictEqual(d.result, d.rows)
        assert.deepStrictEqual([d.meta.gmtoffset, d.meta.currency], [fx.gmtoffset, fx.currency])
        //失敗
        server.reset()
        server.push({ status: 429, body: 'x', headers: { 'Retry-After': '120' } })
        let { r } = await captureLog(() => detailOf(fx.symbol, '2020-01-03', '2020-01-05', o()))
        assert.deepStrictEqual([r.result, r.rows, r.kind, r.halted, r.attempts], [undefined, null, 'rateLimited', true, 1])
    })

    it('D12 useShowLog: 印出重試與結果; 未給時不印(失敗訊息除外)', async function() {
        server.push({ status: 500, body: 'x' }, ok200(makeResult(3)))
        let { ls } = await captureLog(() => downloadData(fx.symbol, '2020-01-02', '2020-01-04', o({ useShowLog: true })))
        assert.ok(ls.some((l) => l === `get data for symbol[${fx.code}] retry 1/3 after 1000ms, kind[httpError] status[500]`), ls.join(' | '))
        assert.ok(ls.some((l) => l === `get data for symbol[${fx.code}] 2020-01-02 -> 2020-01-04 rows[3] invalid[0] openBar[0] duplicate[0]`), ls.join(' | '))
        server.reset()
        server.push(ok200(makeResult(3)))
        let { ls: ls2 } = await captureLog(() => downloadData(fx.symbol, '2020-01-02', '2020-01-04', o()))
        assert.deepStrictEqual(ls2, [])
    })

    it('D13 HTTP 2xx而回應不合格式: useShowLog為true時每次嘗試各印一行invalid response; 未給時不印, 重試用盡後只印失敗訊息', async function() {
        let html = { status: 200, body: '<html>x</html>' }
        server.push(html, html, ok200(makeResult(2)))
        let { r, ls } = await captureLog(() => downloadData(fx.symbol, '2020-01-02', '2020-01-03', o({ useShowLog: true })))
        assert.strictEqual(r.length, 2)
        assert.strictEqual(ls.filter((l) => l === `invalid response for symbol[${fx.code}]`).length, 2, ls.join(' | '))
        //未給: 重試後成功者什麼都不印
        server.reset()
        server.push(html, html, ok200(makeResult(2)))
        let { r: r2, ls: ls2 } = await captureLog(() => downloadData(fx.symbol, '2020-01-02', '2020-01-03', o()))
        assert.strictEqual(r2.length, 2)
        assert.deepStrictEqual(ls2, [])
        //未給: 重試用盡者只有一行失敗訊息
        server.reset()
        server.push(html, html)
        let { r: r3, ls: ls3 } = await captureLog(() => downloadData(fx.symbol, '2020-01-02', '2020-01-03', o({ retryTimes: 1 })))
        assert.strictEqual(r3, undefined)
        assert.deepStrictEqual(ls3, [`can not get data for symbol[${fx.code}] kind[invalidResponse] status[200] code[null] attempts[2]`])
    })

    it('D16 以當地午夜為時間戳之商品於冬季查詢: 期間之兩端依當地日期, 夏令期間之日線與事件不少一天(W1、W4)', async function() {
        //2025-07-01(二)~07-03(四)之倫敦午夜即前一日23:00Z; 冬季查詢時meta.gmtoffset為0
        let sec = (day) => Date.parse(`${day}T00:00:00Z`) / 1000 - 3600
        let r0 = makeResult(3)
        r0.timestamp = ['2025-07-01', '2025-07-02', '2025-07-03'].map(sec)
        r0.meta = { ...r0.meta, exchangeTimezoneName: 'Europe/London', gmtoffset: 0 }
        r0.events = { dividends: { [sec('2025-07-02')]: { amount: 0.4, date: sec('2025-07-02') } } }
        server.push(ok200(r0), ok200(r0))
        let r = await downloadData(fx.symbol, '2025-07-01', '2025-07-02', o({ useEvents: true }))
        assert.deepStrictEqual(r.rows.map((v) => [v.time, v.Open]), [['2025-07-01T00:00:00', bar(0).o], ['2025-07-02T00:00:00', bar(1).o]])
        assert.deepStrictEqual(r.dividends, [{ date: '2025-07-02', amount: 0.4 }])
        let a = await downloadData(fx.symbol, '2025-07-03', '2025-07-03', o())
        assert.deepStrictEqual(a.map((v) => v.Open), [bar(2).o])
    })

    it('D14 endpoint收嚴: 含帳密、\'?\'、\'#\'、空白、控制字元、反斜線或非http(s)者即拒(先於連網); 使用之值取自解析結果', async function() {
        //W16: 檢查之值即使用之值(原型以原字串組網址: 空之'?'與'#'及尾端空白於解析後消失)
        let MSG = 'invalid opt.endpoint: must be an http or https URL without credentials, query, fragment or spaces'
        let bads = [
            'http://user:pass@127.0.0.1/x/', 'http://user@127.0.0.1/x/', 'http://:p@127.0.0.1/x/', 'http://:@127.0.0.1/x/', 'http://@127.0.0.1/x/', 'http://a@b@127.0.0.1/x/',
            'http://127.0.0.1/chart?', 'http://127.0.0.1/chart?a=1', 'http://127.0.0.1/chart#', 'http://127.0.0.1/chart#f',
            'http://127.0.0.1/chart/ ', ' http://127.0.0.1/chart/', 'http://127.0.0.1/a b/', 'http://127.0.0.1/a\tb/', 'http://127.0.0.1/a\nb/',
            'http://127.0.0.1/a\u0000b/', 'http://127.0.0.1/a\u0085b/', 'http://127.0.0.1\\chart\\', 'http://127.0.0.1/a　b/',
            'file:///x/', 'ws://127.0.0.1/', 'javascript:alert(1)', 'http://', 'http:///x', 'http:/127.0.0.1/x/', 'http:127.0.0.1/x/', '//127.0.0.1/x/',
        ]
        for (let e of bads) {
            let err = await rejected(downloadData(fx.symbol, '2020-01-02', '2020-01-03', o({ endpoint: e })))
            assert.strictEqual(err.message, MSG, JSON.stringify(e))
            assert.ok(!err.message.includes('pass'))
        }
        assert.strictEqual(server.reqs().length, 0)
        //使用之值
        let cases = [
            ['http://127.0.0.1:1/x', 'http://127.0.0.1:1/x/'],
            ['HTTP://LOCALHOST:80/v8/chart', 'http://localhost/v8/chart/'],
            ['https://a.b:443/c/', 'https://a.b/c/'],
            ['https://a.b', 'https://a.b/'],
            ['http://127.0.0.1/a%20b/', 'http://127.0.0.1/a%20b/'],
            ['http://127.0.0.1/a/../b/', 'http://127.0.0.1/b/'],
            ['http://127.0.0.1/a@b/', 'http://127.0.0.1/a@b/'], //路徑之'@'可用
        ]
        for (let [v, u] of cases) {
            assert.strictEqual(readDownload(M, fx.symbol, '2020-01-02', '2020-01-03', { endpoint: v }).endpoint, u, v)
        }
        //未帶結尾斜線之假伺服器網址: 補上後送出
        server.push(ok200(makeResult(2)))
        let r = await downloadData(fx.symbol, '2020-01-02', '2020-01-03', o({ endpoint: server.url.replace(/\/$/, '') }))
        assert.strictEqual(r.length, 2)
        assert.ok(server.reqs()[0].url.startsWith(`/v8/finance/chart/${fx.code}?`), server.reqs()[0].url)
    })

    it('D17 停抓跨代號: 某代號得429且Retry-After過長後, 其後各代號之下載不送出而回undefined並印出原因; 期滿後照常', async function() {
        //W7、W11
        server.push({ status: 429, body: 'x', headers: { 'Retry-After': '120' } }, ok200(makeResult(2)))
        let get = (symbol) => captureLog(() => downloadData(symbol, '2020-01-02', '2020-01-03', o()))
        await get(fx.symbol)
        let { r, ls } = await get('5678')
        assert.deepStrictEqual([r, ls, server.reqs().length], [undefined, ['can not get data for symbol[5678.TA] kind[rateLimited] status[null] code[null] attempts[0]'], 1])
        let d = await captureLog(() => detailOf('5678', '2020-01-02', '2020-01-03', o()))
        assert.deepStrictEqual([d.r.kind, d.r.httpStatus, d.r.attempts, d.r.halted], ['rateLimited', null, 0, true])
        c.clock.advance(120000)
        assert.strictEqual((await get('5678')).r.length, 2)
        assert.strictEqual(server.reqs().length, 2)
    })

    it('D15 遠端之錯誤碼(chart.error.code)印出前經遮罩: 控制字元換成?, 至多40字元', async function() {
        //W19(診斷D2): 遠端字串不原樣進log
        let code = `Bad\nRequest\u001b[31m${'x'.repeat(60)}`
        server.push({ status: 400, body: bodyErr(code, 'Invalid input') })
        let { r, ls } = await captureLog(() => downloadData(fx.symbol, '2020-01-02', '2020-01-03', o()))
        assert.strictEqual(r, undefined)
        assert.strictEqual(ls.length, 1)
        let m = /code\[(.*)\] attempts\[1\]$/.exec(ls[0])
        assert.ok(m !== null, ls[0])
        assert.strictEqual(m[1], `Bad?Request?[31m${'x'.repeat(24)}`)
        assert.strictEqual([...m[1]].length, 40)
        assert.ok(!ls[0].includes('\n') && !ls[0].includes('\u001b'))
        //無code時為null
        server.reset()
        server.push({ status: 401, body: 'x' })
        let { ls: ls2 } = await captureLog(() => downloadData(fx.symbol, '2020-01-02', '2020-01-03', o()))
        assert.ok(ls2[0].endsWith('code[null] attempts[1]'), ls2[0])
    })

})
