import assert from 'assert'
import http from 'http'
import { getFetchOpts, requestChart } from '../src/requestChart.mjs'
import createDwdata from '../src/createDwdata.mjs'
import fx from './tools/fixture.mjs'
import createFakeServer from './tools/fakeServer.mjs'
import { setClock, restoreClock, watchFetch, waitUntil } from './tools/fakeClock.mjs'
import { makeResult, body, bodyErr } from './tools/chartData.mjs'


//規格: sgud/rule/rulebook.md 之 W7(重試、間隔、Retry-After與上限、逾時、停抓)、W8(請求結果之分類)、W10(請求之節制)、W14(資料來源)、W16(轉址、本體、標頭)、W18(節制與停抓之狀態)、W25(請求層之底層與其接線)
//請求之機制由w-dwdata-source處理並由其測試涵蓋; 此處驗本套件之接線: 分類與結果之對映、設定之傳入、經HTTP可觀察之行為

let server = null
let other = null //另一個來源(不同埠即不同源、不同主機鍵)
let c = null //假時鐘與其事件(tools/fakeClock.mjs)

//fo, 預設之選項(不節制)
let fo = (o = {}) => getFetchOpts({ timeInterval: 0, ...o })

//ok200, 一般之成功回應
let ok200 = () => ({ status: 200, body: body(makeResult(2)) })

//rep, n個相同之腳本元素
let rep = (n, s) => Array.from({ length: n }, () => s)

//run, 打一次假伺服器(等待由假時鐘推進)
let run = (f = fo(), hooks = {}, srv = server) => requestChart(`${srv.url}X?period1=1&period2=2&interval=1d&events=div%2Csplits`, f, { ...hooks, onTrace: c.trace(hooks.onTrace) })

//fresh, 清空兩個伺服器並換上新之假時鐘(節制與停抓之狀態隨之全新), 再設定腳本
let fresh = (...script) => {
    server.reset()
    other.reset()
    c = setClock()
    server.push(...script)
}

//tick, 讓已就緒之回調執行完畢
let tick = () => new Promise((resolve) => setImmediate(resolve))


describe('api-requestChart', function() {

    before(async function() {
        server = await createFakeServer()
        other = await createFakeServer()
    })

    beforeEach(function() {
        fresh()
    })

    afterEach(function() {
        server.end()
        other.end()
    })

    after(async function() {
        restoreClock()
        await server.close()
        await other.close()
    })

    it('K1 請求成功時只送1次、不等待; 帶User-Agent與Accept; 回傳chart.result[0]', async function() {
        //W7: 請求成功時不多送請求、不多等待; W14: 須帶一般之User-Agent
        server.push(ok200())
        let r = await run()
        assert.strictEqual(server.reqs().length, 1)
        assert.deepStrictEqual([c.waits(), c.of('wait')], [[], []])
        assert.deepStrictEqual(Object.keys(r), ['kind', 'httpStatus', 'code', 'attempts', 'halted', 'data'])
        assert.deepStrictEqual([r.kind, r.httpStatus, r.code, r.attempts, r.halted], ['ok', 200, null, 1, false])
        assert.strictEqual(r.data.timestamp.length, 2)
        assert.strictEqual(server.reqs()[0].headers['user-agent'], 'Mozilla/5.0')
        assert.strictEqual(server.reqs()[0].headers['accept'], 'application/json')
        assert.strictEqual(server.reqs()[0].url, '/v8/finance/chart/X?period1=1&period2=2&interval=1d&events=div%2Csplits')
        //fetch另送之標頭(README寫明; 本套件不另設): accept-language與sec-fetch-mode
        assert.deepStrictEqual([server.reqs()[0].headers['accept-language'], server.reqs()[0].headers['sec-fetch-mode']], ['*', 'cors'])
        //指定User-Agent
        server.push(ok200())
        await run(fo(), { userAgent: 'my-agent/1.0' })
        assert.strictEqual(server.reqs()[1].headers['user-agent'], 'my-agent/1.0')
    })

    it('K2 5xx重試3次, 間隔1、3、9秒, 其後成功即停', async function() {
        //W7: 第i次重試前等timeRetry*3^(i-1)
        server.push({ status: 500, body: 'e1' }, { status: 502, body: 'e2' }, { status: 503, body: 'e3' }, ok200())
        let r = await run()
        assert.strictEqual(server.reqs().length, 4)
        assert.deepStrictEqual(c.waits(), [1000, 3000, 9000])
        assert.strictEqual(c.clock.mono(), 13000) //實際等待之總時間同事件所示
        assert.deepStrictEqual([r.kind, r.attempts, r.halted], ['ok', 4, false])
    })

    it('K3 重試用盡仍失敗: 共1+retryTimes次, 回傳最後一次之狀態; retryTimes、timeRetry、timeRetryMax可調; 5xx不標記halted', async function() {
        //W7
        let e500 = { status: 500, body: 'a' }
        server.push(e500, e500, e500, { status: 504, body: bodyErr('Gateway', 'x') })
        let r = await run()
        assert.strictEqual(server.reqs().length, 4)
        assert.deepStrictEqual([r.kind, r.httpStatus, r.code, r.attempts, r.halted, r.data], ['httpError', 504, 'Gateway', 4, false, null])
        let cases = [
            [{ retryTimes: 0 }, []], //不重試
            [{ retryTimes: 4, timeRetry: 500 }, [500, 1500, 4500, 13500]],
            [{ timeRetry: 30000 }, [30000, 60000, 60000]], //每次等待不超過timeRetryMax
            [{ timeRetry: 30000, timeRetryMax: 40000 }, [30000, 40000, 40000]],
        ]
        for (let [o, ws] of cases) {
            fresh(...rep(5, e500))
            r = await run(fo(o))
            assert.deepStrictEqual([server.reqs().length, c.waits(), r.attempts, r.kind], [ws.length + 1, ws, ws.length + 1, 'httpError'], JSON.stringify(o))
        }
    })

    it('K4 429: 有Retry-After(秒數或HTTP日期)且不超過上限時依之; 超過上限即停止(halted)且不再重試; 用盡重試亦停止', async function() {
        //W7: Retry-After ≤ timeRetryMax時依之, 超過或用盡 ⇒ halted
        let t0 = Date.parse('2026-01-01T00:00:00Z') //假時鐘之起點
        let e429 = (v) => ({ status: 429, body: 'x', headers: v === undefined ? {} : { 'Retry-After': v } })
        for (let [v, ms] of [['7', 7000], ['60', 60000], [new Date(t0 + 5000).toUTCString(), 5000]]) { //60秒為上限本身
            fresh(e429(v), ok200())
            let r = await run()
            assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind, r.halted], [2, [ms], 'ok', false], v)
        }
        //超過上限
        fresh(e429('61'))
        let r = await run()
        assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind, r.httpStatus, r.attempts, r.halted, r.data], [1, [], 'rateLimited', 429, 1, true, null])
        //無Retry-After或無法解析者依退避; 用盡重試後停止
        fresh(e429(), e429('soon'), e429(), e429())
        r = await run()
        assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind, r.halted], [4, [1000, 3000, 9000], 'rateLimited', true])
        //附來源之錯誤代碼
        fresh({ status: 429, body: bodyErr('Too Many Requests', 'x') })
        r = await run(fo({ retryTimes: 0 }))
        assert.deepStrictEqual(r, { kind: 'rateLimited', httpStatus: 429, code: 'Too Many Requests', attempts: 1, halted: true, data: null })
    })

    it('K5 403: 重試; 用盡重試即停止(halted); 重試後成功則不停止', async function() {
        //W7
        let e403 = { status: 403, body: '<html>waf</html>' }
        server.push(e403, e403, ok200())
        let r = await run()
        assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind, r.halted], [3, [1000, 3000], 'ok', false])
        fresh(...rep(4, e403))
        r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind, r.httpStatus, r.halted], [4, 'blocked', 403, true])
        //附來源之錯誤代碼
        fresh({ status: 403, body: bodyErr('Forbidden', 'x') })
        r = await run(fo({ retryTimes: 0 }))
        assert.deepStrictEqual(r, { kind: 'blocked', httpStatus: 403, code: 'Forbidden', attempts: 1, halted: true, data: null })
    })

    it('K6 404、400、其餘4xx不重試: 404為notFound, 400之Data doesn\'t exist為noData, 其餘400為badRequest', async function() {
        //W8; 各格: [回應, kind, httpStatus, code]
        let cases = [
            [{ status: 404, body: bodyErr('Not Found', 'No data found, symbol may be delisted') }, 'notFound', 404, 'Not Found'],
            [{ status: 404, body: '<html>nf</html>' }, 'notFound', 404, null],
            [{ status: 400, body: bodyErr('Bad Request', 'Data doesn\'t exist for startDate = 1, endDate = 2') }, 'noData', 400, 'Bad Request'],
            [{ status: 400, body: bodyErr('Bad Request', 'Invalid input - start date cannot be after end date.') }, 'badRequest', 400, 'Bad Request'],
            [{ status: 400, body: bodyErr('Bad Request', 'Data doesn\'t') }, 'badRequest', 400, 'Bad Request'], //只認完整前綴
            [{ status: 400, body: bodyErr('Bad Request', 'x Data doesn\'t exist') }, 'badRequest', 400, 'Bad Request'], //須在開頭
            [{ status: 400, body: bodyErr('Bad Request', 5) }, 'badRequest', 400, 'Bad Request'], //說明非字串
            [{ status: 400, body: 'plain' }, 'badRequest', 400, null],
            [{ status: 401, body: 'x' }, 'httpError', 401, null],
            [{ status: 410, body: 'x' }, 'httpError', 410, null],
            [{ status: 418, body: 'x' }, 'httpError', 418, null],
            [{ status: 499, body: bodyErr(5, 'x') }, 'httpError', 499, null], //code非字串為null
            [{ status: 200, body: bodyErr('Not Found', 'x') }, 'notFound', 200, 'Not Found'],
        ]
        for (let [s, kind, httpStatus, code] of cases) {
            fresh(s)
            let r = await run()
            assert.deepStrictEqual(r, { kind, httpStatus, code, attempts: 1, halted: false, data: null }, JSON.stringify(s))
            assert.deepStrictEqual([server.reqs().length, c.waits()], [1, []], JSON.stringify(s))
        }
    })

    it('K7 HTTP 2xx而回應不合格式(HTML頁面、缺meta、非物件、JSON為null或數字、空本體、204)視為invalidResponse並重試, 不標記halted', async function() {
        //W8: 避免被當成資料或當成無資料
        let bads = [
            { status: 200, body: '<html>challenge</html>' },
            { status: 200, body: [] },
            { status: 200, body: {} },
            { status: 200, body: null },
            { status: 200, body: 5 },
            { status: 200, body: '' },
            { empty: true, status: 204 },
            { status: 200, body: { chart: { result: [], error: null } } },
            { status: 200, body: { chart: { result: [{}], error: null } } },
            { status: 200, body: { chart: { result: [{ meta: 5 }], error: null } } },
            { status: 200, body: { chart: { result: { 0: { meta: {} } }, error: null } } }, //result非陣列
            { status: 200, body: bodyErr('Server Error', 'x') },
        ]
        for (let b of bads) {
            fresh(b, b, b, b)
            let r = await run()
            assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind, r.httpStatus, r.halted, r.data], [4, [1000, 3000, 9000], 'invalidResponse', b.status, false, null], JSON.stringify(b).slice(0, 60))
        }
        assert.strictEqual(server.reqs().length, 4)
        //末格之code為來源之錯誤代碼
        fresh({ status: 200, body: bodyErr('Server Error', 'x') })
        assert.strictEqual((await run(fo({ retryTimes: 0 }))).code, 'Server Error')
        //重試後成功; 2xx不限200
        fresh({ status: 200, body: '<html>challenge</html>' }, { status: 299, body: body(makeResult(2)) })
        let r = await run()
        assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind, r.httpStatus], [2, [1000], 'ok', 299])
    })

    it('K8 逾時: 不回應之請求於timeRequest後中止(不早於其時)並重試; 標頭已到而本體不完者亦為逾時', async function() {
        //W7: 單一請求之逾時(自送出至收完回應, 含本體)
        server.push({ hang: true }, { hang: true })
        let p = run(fo({ timeRequest: 300, retryTimes: 1 }))
        await waitUntil(() => server.reqs().length === 1)
        c.clock.advance(299)
        await tick()
        assert.strictEqual(c.of('result').length, 0)
        c.clock.advance(1)
        await waitUntil(() => server.reqs().length === 2)
        c.clock.advance(300)
        let r = await p
        assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind, r.attempts, r.httpStatus, r.halted], [2, [1000], 'timeout', 2, null, false])
        //標頭已送、本體不完(W16)
        let w = watchFetch()
        try {
            fresh(...rep(2, { status: 200, partial: '{"chart":' }))
            p = run(fo({ timeRequest: 300, retryTimes: 1 }))
            await waitUntil(() => w.count() === 1)
            await tick()
            c.clock.advance(300)
            await waitUntil(() => w.count() === 2)
            await tick()
            c.clock.advance(300)
            r = await p
        }
        finally {
            w.restore()
        }
        assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind, r.attempts, r.httpStatus], [2, [1000], 'timeout', 2, null])
    })

    it('K9 連線不到(埠未監聽)為network並重試(碼取自cause); 連線中斷(socket hang up)重試後可成功', async function() {
        //W8: 連線錯誤; W16: fetch之系統錯誤碼在err.cause.code
        let srv = http.createServer()
        await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
        let p = srv.address().port
        await new Promise((resolve) => srv.close(resolve))
        let r = await requestChart(`http://127.0.0.1:${p}/x`, fo({ retryTimes: 1 }), { onTrace: c.trace() })
        assert.deepStrictEqual(r, { kind: 'network', httpStatus: null, code: 'ECONNREFUSED', attempts: 2, halted: false, data: null })
        assert.deepStrictEqual(c.waits(), [1000])
        //切斷
        fresh({ destroy: true }, ok200())
        r = await run()
        assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind], [2, [1000], 'ok'])
        //Fetch禁用之埠(6000): 送出前即失敗(不連線), 為network(README寫明)
        r = await requestChart('http://127.0.0.1:6000/x', fo({ retryTimes: 0 }), { onTrace: c.trace() })
        assert.deepStrictEqual([r.kind, r.httpStatus, r.attempts], ['network', null, 1])
    })

    it('K10 錯誤碼: 連線、標頭、本體之逾時碼為timeout, 其餘為network; 取自cause.code, 無則code, 非字串為null; 皆重試', async function() {
        //W8、W16; 以替身造出各錯誤(真實之逾時須等數分鐘)
        let realFetch = globalThis.fetch
        let cases = [
            [new TypeError('fetch failed', { cause: { code: 'ETIMEDOUT' } }), 'timeout', 'ETIMEDOUT'],
            [new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }), 'timeout', 'UND_ERR_CONNECT_TIMEOUT'],
            [new TypeError('fetch failed', { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } }), 'timeout', 'UND_ERR_HEADERS_TIMEOUT'],
            [new TypeError('fetch failed', { cause: { code: 'UND_ERR_BODY_TIMEOUT' } }), 'timeout', 'UND_ERR_BODY_TIMEOUT'],
            [Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), 'timeout', 'ETIMEDOUT'],
            [Object.assign(new Error('x', { cause: { code: 'ECONNRESET' } }), { code: 'ETIMEDOUT' }), 'network', 'ECONNRESET'],
            [Object.assign(new Error('x', { cause: { code: 5 } }), { code: 'ETIMEDOUT' }), 'timeout', 'ETIMEDOUT'],
            [Object.assign(new Error('x'), { code: 'ECONNABORTED' }), 'network', 'ECONNABORTED'],
            [Object.assign(new Error('x'), { code: 5 }), 'network', null],
            [new Error('x'), 'network', null],
        ]
        try {
            for (let [err, kind, code] of cases) {
                fresh()
                globalThis.fetch = async () => {
                    throw err
                }
                let r = await run(fo({ retryTimes: 1 }))
                assert.deepStrictEqual(r, { kind, httpStatus: null, code, attempts: 2, halted: false, data: null }, `${kind} ${code}`)
            }
        }
        finally {
            globalThis.fetch = realFetch
        }
    })

    it('K11 請求之節制: 對同一主機任兩次請求之送出至少相隔timeInterval; 並行呼叫依序通過; 0為不節制; 前後兩次不同者取較大者; 不同主機不互等', async function() {
        //W10: 預設700毫秒
        let f = fo({ timeInterval: 700 })
        let starts = []
        let hooks = { onTrace: (e) => e.type === 'attempt' && starts.push(c.clock.mono()) }
        server.push(...rep(6, ok200()))
        await run(f, hooks) //第1次: 無等待
        await run(f, hooks) //時鐘未前進 ⇒ 等700
        c.clock.advance(200)
        await run(f, hooks) //距上次已200 ⇒ 等500
        c.clock.advance(700)
        await run(f, hooks) //距上次已700 ⇒ 不等(恰為間隔)
        assert.deepStrictEqual(starts, [0, 700, 1400, 2100])
        //並行2次(緊接於上次送出之後): 依序通過, 各等700
        await Promise.all([run(f, hooks), run(f, hooks)])
        assert.deepStrictEqual(starts, [0, 700, 1400, 2100, 2800, 3500])
        assert.strictEqual(server.reqs().length, 6)
        //觀察回調: 開始等待前為wait, 等待後為gate
        assert.deepStrictEqual(c.of('wait').map((e) => [e.ms, e.reason]), [[700, 'gap'], [500, 'gap'], [700, 'gap'], [700, 'gap']])
        assert.deepStrictEqual(c.of('gate').map((e) => e.ms), [700, 500, 700, 700])
        //0為不節制
        fresh(...rep(5, ok200()))
        await run(fo({ timeInterval: 0 }))
        await run(fo({ timeInterval: 0 }))
        assert.deepStrictEqual([c.clock.mono(), c.of('wait').length], [0, 0])
        //最短之間隔(1毫秒)亦通知
        fresh(ok200(), ok200())
        await run(fo({ timeInterval: 1 }))
        await run(fo({ timeInterval: 1 }))
        assert.deepStrictEqual(c.of('gate').map((e) => e.ms), [1])
        fresh(...rep(3, ok200()))
        await run(fo({ timeInterval: 0 }))
        //前後兩次不同: 取較大者(0之後700、700之後0皆等700)
        await run(f)
        assert.strictEqual(c.clock.mono(), 700)
        await run(fo({ timeInterval: 0 }))
        assert.strictEqual(c.clock.mono(), 1400)
        //不同主機
        other.push(ok200())
        await run(f, {}, other)
        assert.strictEqual(c.clock.mono(), 1400)
    })

    it('K12 重試亦經節制: 重試之等待後再送出時仍相隔至少timeInterval', async function() {
        //W10: 含重試
        server.push({ status: 500, body: 'x' }, ok200())
        await run(fo({ timeInterval: 2500, timeRetry: 1000 }))
        //第1次送出於0; 重試等1000, 再送出前距上次僅1000 ⇒ 節制再等1500
        assert.deepStrictEqual([c.waits(), c.of('wait').map((e) => e.ms), c.clock.mono()], [[1000], [1500], 2500])
        assert.strictEqual(server.reqs().length, 2)
    })

    it('K13 觀察回調onTrace: 事件之次序與內容(kind為本套件之分類名); 回調拋錯或非函數不影響結果; 未曾等待者無wait與gate(真時鐘亦然)', async function() {
        //以事件(不以時間)同步
        server.push({ status: 500, body: 'x' }, { status: 200, body: '<html>' }, { status: 400, body: bodyErr('Bad Request', 'Data doesn\'t exist for x') })
        await run()
        assert.deepStrictEqual(c.evs, [
            { type: 'attempt', n: 1 },
            { type: 'result', n: 1, kind: 'httpError', httpStatus: 500 },
            { type: 'retry', n: 1, ms: 1000, kind: 'httpError' },
            { type: 'attempt', n: 2 },
            { type: 'result', n: 2, kind: 'invalidResponse', httpStatus: 200 },
            { type: 'retry', n: 2, ms: 3000, kind: 'invalidResponse' },
            { type: 'attempt', n: 3 },
            { type: 'result', n: 3, kind: 'noData', httpStatus: 400 },
            { type: 'done', kind: 'noData', attempts: 3 },
        ])
        assert.ok(Object.isFrozen(c.evs[0]))
        //停抓: halt
        fresh({ status: 429, body: 'x', headers: { 'Retry-After': '61' } })
        await run()
        assert.deepStrictEqual(c.evs.slice(2), [{ type: 'halt', kind: 'rateLimited', scope: 'key' }, { type: 'done', kind: 'rateLimited', attempts: 1 }])
        //回調拋錯、回傳rejection、非函數; 真時鐘下未曾等待者無gate
        restoreClock()
        for (let onTrace of [() => {
            throw new Error('boom')
        }, async () => {
            throw new Error('boom')
        }, 'x', 5, null]) {
            server.reset()
            server.push(ok200())
            let r = await requestChart(`${server.url}X`, fo(), { onTrace })
            assert.strictEqual(r.kind, 'ok')
        }
        let types = []
        server.reset()
        server.push(ok200())
        await requestChart(`${server.url}X`, fo(), { onTrace: (e) => types.push(e.type) })
        assert.deepStrictEqual(types, ['attempt', 'result', 'done'])
    })

    it('K14 onInvalid與log: 每次得到不合格式之回應呼叫onInvalid; 重試前呼叫log, kind為本套件之分類名', async function() {
        let n = 0
        let logs = []
        let hooks = { onInvalid: () => n++, log: (m) => logs.push(m) }
        server.push({ status: 503, body: 'x' }, { status: 200, body: '<html>' }, { status: 200, body: 5 }, ok200())
        await run(fo(), hooks)
        assert.strictEqual(n, 2)
        assert.deepStrictEqual(logs, [
            'retry 1/3 after 1000ms, kind[httpError] status[503]',
            'retry 2/3 after 3000ms, kind[invalidResponse] status[200]',
            'retry 3/3 after 9000ms, kind[invalidResponse] status[200]',
        ])
        //onInvalid於得到該回應時即呼叫, 先於其重試之訊息
        let seq = []
        fresh({ status: 200, body: 5 }, { status: 500, body: 'x' }, { status: 200, body: 5 })
        await run(fo({ retryTimes: 2 }), { onInvalid: () => seq.push('invalid'), log: () => seq.push('retry') })
        assert.deepStrictEqual(seq, ['invalid', 'retry', 'retry', 'invalid'])
        //連線中斷之重試: 狀態為null
        logs.length = 0
        fresh({ destroy: true }, ok200())
        await run(fo(), hooks)
        assert.deepStrictEqual([n, logs], [2, ['retry 1/3 after 1000ms, kind[network] status[null]']])
    })

    it('K15 Retry-After之寫法: 多個(多行標頭或以逗號分隔)依文法逐項解析, 取有效者之最長; 不合者略去, 皆不合則依退避', async function() {
        //W16(經HTTP之代表格; 文法之逐項由底層之測試涵蓋)
        let cases = [
            [['2', '3'], 3000], //兩行標頭
            ['3 ,\t2', 3000],
            ['Thu, 01 Jan 2026 00:00:05 GMT, 2', 5000], //日期內之逗號不切開
            ['2, Thu, 01 Jan 2026 00:00:09 GMT', 9000],
            ['soon, 4', 4000],
            ['4, -1', 4000],
            ['0', 0],
            ['Thu, 01 Jan 2015 00:00:00 GMT', 0], //過去之日期不等待
            ['Thu, 01 Jan 0049 00:00:00 GMT, 3', 3000], //年份0000~0099為過去(不當成2000年代)
            ['Mon, 30 Feb 2026 00:00:00 GMT, 5', 5000], //不存在之日期略去
            ['Mon, 30 Feb 2026 00:00:00 GMT', 1000], //皆不合: 依退避
            ['Thu, 01 Jan 2026 24:00:00 GMT', 1000],
            ['x, y', 1000],
            ['-5', 1000],
            ['1.5', 1000],
            ['5 5 5', 1000],
        ]
        for (let [v, ms] of cases) {
            fresh({ status: 429, body: 'x', headers: { 'Retry-After': v } }, ok200())
            let r = await run()
            assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind], [2, [ms], 'ok'], JSON.stringify(v))
        }
    })

    it('K16 標頭已到而本體失敗: 429與403依狀態(保住Retry-After之等待與halted), 其餘依本體之錯誤為network', async function() {
        //W16
        let cut = (status, headers) => ({ status, partial: '{"chart":', cut: true, headers })
        server.push(cut(429, { 'Retry-After': '7' }), ok200())
        let r = await run()
        assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind], [2, [7000], 'ok'])
        //429之Retry-After超過上限: halted
        fresh(cut(429, { 'Retry-After': '120' }))
        r = await run()
        assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind, r.halted], [1, [], 'rateLimited', true])
        //403用盡重試: halted
        fresh(...rep(4, cut(403)))
        r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind, r.httpStatus, r.halted], [4, 'blocked', 403, true])
        //本體懸置至逾時: 429仍依狀態等Retry-After; 403為blocked
        let w = watchFetch()
        try {
            fresh({ status: 429, partial: '{"chart":', headers: { 'Retry-After': '5' } }, ok200())
            let p = run(fo({ timeRequest: 300 }))
            await waitUntil(() => w.count() === 1)
            await tick()
            c.clock.advance(300)
            r = await p
            assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind], [2, [5000], 'ok'])
            server.end()
            fresh({ status: 403, partial: '<html>' })
            p = run(fo({ timeRequest: 300, retryTimes: 0 }))
            await waitUntil(() => w.count() === 3)
            await tick()
            c.clock.advance(300)
            r = await p
            assert.deepStrictEqual([r.kind, r.httpStatus, r.halted], ['blocked', 403, true])
        }
        finally {
            w.restore()
        }
        //500與200之本體切斷: network(重試), 不為httpError或invalidResponse
        for (let s of [500, 200]) {
            fresh(cut(s), ok200())
            r = await run()
            assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind], [2, [1000], 'ok'], String(s))
            fresh(cut(s))
            r = await run(fo({ retryTimes: 0 }))
            assert.deepStrictEqual([r.kind, r.httpStatus, r.code], ['network', null, 'UND_ERR_SOCKET'], String(s))
        }
    })

    it('K17 本體之編碼: gzip與BOM之JSON為ok; 壞之gzip為network並重試; Content-Type不影響JSON之解析', async function() {
        //W16
        let okJson = body(makeResult(3))
        let text = Buffer.from(JSON.stringify(okJson), 'utf8')
        for (let s of [
            { gzip: okJson },
            { raw: Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), text]), headers: { 'Content-Type': 'application/json' } },
            { raw: text, headers: { 'Content-Type': 'text/html' } },
        ]) {
            fresh(s)
            let r = await run()
            assert.deepStrictEqual([r.kind, r.data.timestamp.length], ['ok', 3])
        }
        //壞之gzip: 解壓失敗(本體之錯誤)
        let bad = { raw: Buffer.from('not a gzip stream'), headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' } }
        fresh(bad, ok200())
        let r = await run()
        assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind], [2, [1000], 'ok'])
        fresh(bad)
        r = await run(fo({ retryTimes: 0 }))
        assert.deepStrictEqual([r.kind, r.code], ['network', 'Z_DATA_ERROR'])
    })

    it('K18 轉址: 同源者跟隨, 至多5次; 不同源、超過5次、網址無法解析者判invalidResponse並重試, 不向他源送出; 300與無Location者為httpError, 不重試', async function() {
        //W16: 不靜默取用他處之資料
        for (let s of [301, 302, 303, 307, 308]) {
            fresh({ location: '/v8/finance/chart/Y', status: s }, ok200())
            let r = await run()
            assert.deepStrictEqual([server.reqs().length, server.reqs()[1].url, r.kind, r.attempts, c.waits()], [2, '/v8/finance/chart/Y', 'ok', 1, []], String(s))
        }
        //不同源(另一個埠)與無法解析之網址: httpStatus為該轉址之狀態
        for (let [location, status] of [...[301, 302, 303, 307, 308].map((s) => [`${other.url}Z`, s]), ['http://[', 302]]) {
            fresh(...rep(2, { location, status }))
            other.push(ok200(), ok200())
            let r = await run(fo({ retryTimes: 1 }))
            assert.deepStrictEqual([server.reqs().length, other.reqs().length, c.waits()], [2, 0, [1000]], `${location} ${status}`)
            assert.deepStrictEqual(r, { kind: 'invalidResponse', httpStatus: status, code: null, attempts: 2, halted: false, data: null }, `${location} ${status}`)
        }
        //其餘3xx與無Location: 不跟隨, 不重試
        for (let s of [...[300, 304, 305, 306, 309].map((status) => ({ location: '/v8/finance/chart/Y', status })), { location: null, status: 301 }]) {
            fresh(s, ok200())
            let r = await run()
            assert.deepStrictEqual([server.reqs().length, r.kind, r.httpStatus, r.attempts], [1, 'httpError', s.status, 1], String(s.status))
        }
        //5次轉址後之200為ok; 第6次轉址不跟隨
        let reds = [1, 2, 3, 4, 5, 6].map((i) => ({ location: `/v8/finance/chart/R${i}`, status: 301 }))
        fresh(...reds.slice(0, 5), ok200())
        let r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind, r.attempts], [6, 'ok', 1])
        fresh(...reds)
        r = await run(fo({ retryTimes: 0 }))
        assert.deepStrictEqual([server.reqs().length, r.kind, r.httpStatus], [6, 'invalidResponse', 301])
    })

    it('K19 User-Agent: 只送可見之ASCII(1~256字元, 首尾非空白), 其餘於入口改用預設(含控制字元或非Latin-1者無法送出)', async function() {
        //W16
        let { downloadData } = createDwdata(fx.market)
        let goods = ['a', 'my agent/1.0 (x; y)', 'x'.repeat(256), '~!@#']
        let bads = ['', ' ', ' x', 'x ', 'a\nb', 'a\rb', 'a\u0000b', '中文', 'café', 'x'.repeat(257), 5, null, {}, ['a']]
        for (let ua of [...goods, ...bads]) {
            fresh(ok200())
            let rows = await downloadData(fx.symbol, '2020-01-02', '2020-01-03', { endpoint: server.url, userAgent: ua, onTrace: c.trace() })
            assert.deepStrictEqual([rows.length, server.reqs().length, server.reqs()[0].headers['user-agent']], [2, 1, goods.includes(ua) ? ua : 'Mozilla/5.0'], JSON.stringify(ua).slice(0, 30))
        }
    })

    it('K20 節制與停抓跨模組: 同一行程內本套件之兩份模組(如各自被打包者)共用同一狀態', async function() {
        //W18: 薄包裝之dist內嵌本套件時, 同一行程內有兩份模組
        let rc2 = await import('../src/requestChart.mjs?copy=k20')
        assert.notStrictEqual(rc2.requestChart, requestChart)
        let f = fo({ timeInterval: 700 })
        server.push(...rep(3, ok200()), { status: 429, body: 'x', headers: { 'Retry-After': '61' } })
        await requestChart(`${server.url}A`, f, { onTrace: c.trace() })
        await rc2.requestChart(`${server.url}B`, f, { onTrace: c.trace() }) //另一份模組: 距上次0 ⇒ 等700
        c.clock.advance(300)
        await requestChart(`${server.url}C`, f, { onTrace: c.trace() }) //回到第一份: 距上次300 ⇒ 等400
        assert.deepStrictEqual(c.of('wait').map((e) => e.ms), [700, 400])
        //第一份停抓後, 另一份不送出
        await requestChart(`${server.url}D`, f, { onTrace: c.trace() })
        let r = await rc2.requestChart(`${server.url}E`, f, { onTrace: c.trace() })
        assert.deepStrictEqual([r.kind, r.attempts, r.halted, server.reqs().length], ['rateLimited', 0, true, 4])
    })

    it('K21 系統時鐘往回撥不影響節制: 仍依實際經過之時間等待, 不超過timeInterval', async function() {
        //W10
        let f = fo({ timeInterval: 700 })
        server.push(...rep(3, ok200()))
        await run(f)
        let now = c.clock.now
        c.clock.now = () => now() - 3600000 //往回撥1小時
        await run(f)
        c.clock.advance(200)
        await run(f)
        assert.deepStrictEqual(c.of('wait').map((e) => e.ms), [700, 500])
    })

    it('K23 重試之等待於次數很多時仍為有限值: timeRetry為0者一律為0; 其餘依3倍遞增至上限後固定於上限', async function() {
        //W7: 第i次重試前等timeRetry*3^(i-1), 每次不超過timeRetryMax; 次數多時3之次方超出可表示範圍
        let e500 = { status: 500, body: 'x' }
        let ls = []
        server.push(...rep(651, e500))
        let r = await run(fo({ timeRetry: 0, retryTimes: 650 }), { log: (msg) => ls.push(msg) })
        assert.deepStrictEqual([r.attempts, c.waits().length, server.reqs().length], [651, 650, 651])
        assert.deepStrictEqual([...new Set(c.waits())], [0])
        assert.strictEqual(ls[649], 'retry 650/650 after 0ms, kind[httpError] status[500]')
        //上限以內者為3之次方(各值手算), 其後固定於上限
        fresh(...rep(24, e500))
        await run(fo({ timeRetry: 1, timeRetryMax: 2147483647, retryTimes: 22 }))
        assert.deepStrictEqual(c.waits().slice(0, 5), [1, 3, 9, 27, 81])
        assert.deepStrictEqual(c.waits().slice(18), [387420489, 1162261467, 2147483647, 2147483647])
        //上限小於timeRetry或為0者即為上限
        for (let [timeRetryMax, ms] of [[7, 7], [0, 0]]) {
            fresh(...rep(4, e500))
            await run(fo({ timeRetry: 10, timeRetryMax }))
            assert.deepStrictEqual(c.waits(), [ms, ms, ms])
        }
    })

    it('K24 timeRetry為0只使退避之等待為0: 429帶Retry-After者仍依其秒數等待, retry事件之ms為其值', async function() {
        //W7; README〈Options〉之timeRetry
        let ls = []
        server.push({ status: 500, body: 'x' }, { status: 429, body: 'x' }, { status: 429, body: 'x', headers: { 'Retry-After': '7' } }, ok200())
        let r = await run(fo({ timeRetry: 0 }), { log: (msg) => ls.push(msg) })
        assert.strictEqual(r.kind, 'ok')
        assert.deepStrictEqual(c.waits(), [0, 0, 7000])
        assert.ok(ls[2].includes('after 7000ms'), ls[2])
    })

    it('K26 停抓跨呼叫: 429之Retry-After過長、429或403用盡重試後, 同一主機其後之呼叫於剩餘時間超過timeRetryMax時不送出, 不超過時等待後送出; 他主機照送', async function() {
        //W7、W18: 續送會延長封鎖
        let e429 = { status: 429, body: bodyErr('Too Many', 'x') }
        let e403 = { status: 403, body: 'x' }
        let cases = [
            //[名稱, 觸發之腳本, 停抓之毫秒數]
            ['429之Retry-After過長', [{ ...e429, headers: { 'Retry-After': '3600' } }], 3600000],
            ['429用盡重試', rep(4, e429), 600000],
            ['403用盡重試', rep(4, e403), 600000],
            ['Retry-After逾24小時者以24小時計', [{ ...e429, headers: { 'Retry-After': '200000' } }], 86400000],
        ]
        for (let [name, script, ms] of cases) {
            fresh(...script)
            let r = await run()
            assert.strictEqual(r.halted, true, name)
            let n = server.reqs().length
            //停抓中: 不送出; 狀態與代碼為null(不帶前一次嘗試者), kind為rateLimited
            let t = c.clock.mono()
            c.clock.advance(ms - 60001)
            c.evs.length = 0
            server.push(ok200())
            r = await run()
            assert.deepStrictEqual(r, { kind: 'rateLimited', httpStatus: null, code: null, attempts: 0, halted: true, data: null }, name)
            assert.deepStrictEqual([server.reqs().length, c.evs, c.clock.mono() - t], [n, [{ type: 'done', kind: 'rateLimited', attempts: 0 }], ms - 60001], name)
            //他主機照送
            other.push(ok200())
            assert.strictEqual((await run(fo(), {}, other)).kind, 'ok', name)
            //剩餘恰為timeRetryMax: 等待後送出
            c.clock.advance(1)
            r = await run()
            assert.deepStrictEqual([r.kind, r.halted, server.reqs().length], ['ok', false, n + 1], name)
            assert.deepStrictEqual(c.of('wait').map((e) => [e.ms, e.reason]), [[60000, 'cooldown']], name)
        }
        //重試途中才遇停抓者(他呼叫觸發): 已送出之次數照計, 不帶前一次之狀態
        fresh({ status: 500, body: bodyErr('Internal', 'x') }, { ...e429, headers: { 'Retry-After': '120' } })
        let p = requestChart(`${server.url}X`, fo({ timeRetry: 1000 })) //不推進時鐘: 停在重試之等待
        await waitUntil(() => c.clock.delays.includes(1000))
        assert.strictEqual((await run()).halted, true)
        c.clock.advance(1000)
        assert.deepStrictEqual(await p, { kind: 'rateLimited', httpStatus: null, code: null, attempts: 1, halted: true, data: null })
        assert.strictEqual(server.reqs().length, 2)
        //429等待Retry-After期間, 同一主機之他呼叫亦等待
        fresh({ ...e429, headers: { 'Retry-After': '7' } }, ok200(), ok200())
        let p1 = requestChart(`${server.url}A`, fo()) //不推進時鐘
        await waitUntil(() => c.clock.delays.includes(7000))
        c.clock.advance(2000)
        let p2 = run()
        await waitUntil(() => c.of('wait').length === 1)
        assert.deepStrictEqual(c.of('wait').map((e) => [e.ms, e.reason]), [[5000, 'cooldown']])
        assert.deepStrictEqual((await Promise.all([p1, p2])).map((v) => v.kind), ['ok', 'ok'])
    })

    it('K27 其餘失敗不停抓: 5xx、不合格式之回應(含不跟隨之轉址)、連線中斷用盡重試後, 同一主機之下一呼叫立即送出', async function() {
        //W7: 一個代號之異常回應不擋住其他代號
        let scripts = [
            { status: 500, body: 'x' },
            { status: 200, body: '<html>' },
            { location: `${other.url}Z`, status: 302 },
            { destroy: true },
            { status: 404, body: 'x' },
            { status: 400, body: 'x' },
        ]
        for (let s of scripts) {
            fresh(s, ok200())
            let r = await run(fo({ retryTimes: 0 }))
            assert.deepStrictEqual([r.kind === 'ok', r.halted], [false, false], JSON.stringify(s))
            r = await run()
            assert.deepStrictEqual([r.kind, server.reqs().length, c.clock.mono()], ['ok', 2, 0], JSON.stringify(s))
        }
    })

    it('K28 503之Retry-After: 不超過timeRetryMax者改等其值, 超過者不再重試且不停抓; 502附Retry-After者仍依退避', async function() {
        //W7
        let e = (status, v) => ({ status, body: 'x', headers: { 'Retry-After': v } })
        fresh(e(503, '7'), ok200())
        let r = await run()
        assert.deepStrictEqual([c.waits(), r.kind, r.attempts], [[7000], 'ok', 2])
        fresh(e(503, '61'), ok200())
        r = await run()
        assert.deepStrictEqual([server.reqs().length, c.waits(), r.kind, r.httpStatus, r.halted], [1, [], 'httpError', 503, false])
        assert.deepStrictEqual([(await run()).kind, c.clock.mono()], ['ok', 0])
        fresh(e(502, '7'), ok200())
        await run()
        assert.deepStrictEqual(c.waits(), [1000])
    })

    it('K29 本體上限64 MiB: 超過者為tooLarge, 不重試、不停抓; 恰為上限者照收', async function() {
        //W16; 長度由Content-Length宣告, 不實際傳送
        let MAX = 64 * 1024 * 1024
        let big = (n) => ({ status: 200, partial: '{', headers: { 'Content-Length': String(n) } })
        fresh(big(MAX + 1), ok200())
        let r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind, r.httpStatus, r.attempts, r.halted, r.data], [1, 'tooLarge', 200, 1, false, null])
        assert.strictEqual((await run()).kind, 'ok')
        let w = watchFetch()
        try {
            fresh(big(MAX))
            let p = run(fo({ timeRequest: 300, retryTimes: 0 }))
            await waitUntil(() => w.count() === 1)
            await tick()
            c.clock.advance(300)
            assert.strictEqual((await p).kind, 'timeout') //照收而等候其餘本體, 至逾時為止
        }
        finally {
            w.restore()
        }
    })

    it('K30 選項之極值與並行: 範圍內之最大值皆可執行(retryTimes超過2147483647者以其計); 同一主機之並行請求數不受限', async function() {
        //W25: 底層之設定範圍較窄者先夾住
        let ls = []
        server.push({ status: 500, body: 'x' }, ok200())
        let r = await run(fo({ retryTimes: 4294967295, timeRetry: 2147483647, timeRetryMax: 2147483647, timeRequest: 300000, timeInterval: 2147483647 }), { log: (m) => ls.push(m) })
        assert.deepStrictEqual([r.kind, r.attempts, c.waits()], ['ok', 2, [2147483647]])
        assert.deepStrictEqual(ls, ['retry 1/2147483647 after 2147483647ms, kind[httpError] status[500]'])
        //並行1000個(以不回應之替身代替連線; 各請求於逾時才結束, 故皆同時在途)
        fresh()
        let realFetch = globalThis.fetch
        let n = 0
        globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) => {
            n++
            signal.addEventListener('abort', () => reject(signal.reason))
        })
        try {
            let ps = Array.from({ length: 1000 }, () => run(fo({ retryTimes: 0, timeRequest: 300 })))
            await waitUntil(() => n === 1000)
            c.clock.advance(300)
            assert.deepStrictEqual([...new Set((await Promise.all(ps)).map((v) => v.kind))], ['timeout'])
        }
        finally {
            globalThis.fetch = realFetch
        }
    })

})
