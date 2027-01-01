import assert from 'assert'
import http from 'http'
import timers from '../src/timers.mjs'
import { getFetchOpts, classifyResult, parseRetryAfter, requestChart, resetGate, GATE_KEY, TIMEOUT_CODES } from '../src/requestChart.mjs'
import createFakeServer from './tools/fakeServer.mjs'
import { makeResult, body, bodyErr } from './tools/chartData.mjs'


//規格: sgud/rule/rulebook.md 之 W7(重試、間隔、Retry-After與上限、逾時、429與403之停止)、W8(請求結果之分類)、W10(請求之節制)、W14(資料來源)、W16(fetch之請求)、W18(全域節制)

let server = null
let other = null //另一個來源(不同埠即不同源), 供跨來源轉址
let waits = [] //重試前之等待(注入之計時器只記錄毫秒數而不真的等待)
let sleepReal = timers.sleep
let nowReal = timers.now

//fo, 預設之選項(不節制, 以免真的等待)
let fo = (o = {}) => getFetchOpts({ timeInterval: 0, ...o })

//ok200, 一般之成功回應
let ok200 = () => ({ status: 200, body: body(makeResult(2)) })

//run, 打一次假伺服器
let run = (f = fo(), hooks = {}) => requestChart(`${server.url}X?period1=1&period2=2&interval=1d&events=div%2Csplits`, f, hooks)


describe('api-requestChart', function() {

    //recSleep, 只記錄毫秒數而不真的等待
    let recSleep = async (ms) => {
        waits.push(ms)
    }

    before(async function() {
        server = await createFakeServer()
        other = await createFakeServer()
    })

    beforeEach(function() {
        server.reset()
        other.reset()
        waits = []
        timers.sleep = recSleep
        timers.now = nowReal
        resetGate()
    })

    afterEach(function() {
        server.end()
        other.end()
    })

    after(async function() {
        timers.sleep = sleepReal
        timers.now = nowReal
        resetGate()
        await server.close()
        await other.close()
    })

    it('K1 請求成功時只送1次、不等待; 帶User-Agent與Accept; 回傳chart.result[0]', async function() {
        //W7: 請求成功時不多送請求、不多等待; W14: 須帶一般之User-Agent
        server.push(ok200())
        let r = await run()
        assert.strictEqual(server.reqs().length, 1)
        assert.deepStrictEqual(waits, [])
        assert.deepStrictEqual([r.kind, r.httpStatus, r.attempts, r.halted, r.haltKind], ['ok', 200, 1, false, null])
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
        //無效之User-Agent用預設
        server.push(ok200())
        await run(fo(), { userAgent: '' })
        assert.strictEqual(server.reqs()[2].headers['user-agent'], 'Mozilla/5.0')
    })

    it('K2 5xx重試3次, 間隔1、3、9秒(注入之計時器), 其後成功即停', async function() {
        //W7: 第i次重試前等timeRetry*3^(i-1)
        server.push({ status: 500, body: 'e1' }, { status: 502, body: 'e2' }, { status: 503, body: 'e3' }, ok200())
        let r = await run()
        assert.strictEqual(server.reqs().length, 4)
        assert.deepStrictEqual(waits, [1000, 3000, 9000])
        assert.deepStrictEqual([r.kind, r.attempts, r.halted], ['ok', 4, false])
    })

    it('K3 重試用盡仍失敗: 共1+retryTimes次, 回傳最後一次之狀態; retryTimes、timeRetry、timeRetryMax可調; 5xx不標記halted', async function() {
        //W7
        server.push({ status: 500, body: 'a' }, { status: 500, body: 'b' }, { status: 500, body: 'c' }, { status: 504, body: bodyErr('Gateway', 'x') })
        let r = await run()
        assert.strictEqual(server.reqs().length, 4)
        assert.deepStrictEqual([r.kind, r.httpStatus, r.code, r.attempts, r.halted, r.data], ['httpError', 504, 'Gateway', 4, false, null])
        //retryTimes 0: 不重試
        server.reset()
        waits = []
        server.push({ status: 500, body: 'a' })
        r = await run(fo({ retryTimes: 0 }))
        assert.deepStrictEqual([server.reqs().length, waits, r.attempts], [1, [], 1])
        //timeRetry 500與retryTimes 4: 0.5、1.5、4.5、13.5秒
        server.reset()
        server.push({ status: 500, body: 'a' }, { status: 500, body: 'b' }, { status: 500, body: 'c' }, { status: 500, body: 'd' }, { status: 500, body: 'e' })
        waits = []
        await run(fo({ retryTimes: 4, timeRetry: 500 }))
        assert.deepStrictEqual(waits, [500, 1500, 4500, 13500])
        //每次等待不超過timeRetryMax
        server.reset()
        server.push({ status: 500, body: 'a' }, { status: 500, body: 'b' }, { status: 500, body: 'c' }, { status: 500, body: 'd' })
        waits = []
        await run(fo({ timeRetry: 30000 }))
        assert.deepStrictEqual(waits, [30000, 60000, 60000])
        waits = []
        server.reset()
        server.push({ status: 500, body: 'a' }, { status: 500, body: 'b' }, { status: 500, body: 'c' }, { status: 500, body: 'd' })
        await run(fo({ timeRetry: 30000, timeRetryMax: 40000 }))
        assert.deepStrictEqual(waits, [30000, 40000, 40000])
    })

    it('K4 429: 有Retry-After(秒數或HTTP日期)且不超過上限時依之; 超過上限即停止(halted)且不再重試; 用盡重試亦停止', async function() {
        //W7: Retry-After ≤ timeRetryMax時依之, 超過或用盡 ⇒ halted
        server.push({ status: 429, body: 'Too Many Requests', headers: { 'Retry-After': '7' } }, ok200())
        let r = await run()
        assert.deepStrictEqual(waits, [7000])
        assert.deepStrictEqual([r.kind, r.halted], ['ok', false])
        //超過上限
        server.reset()
        server.push({ status: 429, body: 'x', headers: { 'Retry-After': '61' } })
        waits = []
        r = await run()
        assert.deepStrictEqual([server.reqs().length, waits, r.kind, r.attempts, r.halted, r.haltKind], [1, [], 'rateLimited', 1, true, 'rateLimited'])
        //等於上限者依之
        server.reset()
        server.push({ status: 429, body: 'x', headers: { 'Retry-After': '60' } }, ok200())
        waits = []
        r = await run()
        assert.deepStrictEqual([waits, r.halted], [[60000], false])
        //HTTP日期
        let t0 = Date.parse('2026-01-01T00:00:00Z')
        timers.now = () => t0
        server.reset()
        server.push({ status: 429, body: 'x', headers: { 'Retry-After': new Date(t0 + 5000).toUTCString() } }, ok200())
        waits = []
        r = await run()
        assert.deepStrictEqual([waits, r.halted], [[5000], false])
        timers.now = nowReal
        //無Retry-After或無法解析者依退避; 用盡重試後停止
        server.reset()
        server.push({ status: 429, body: 'x' }, { status: 429, body: 'x', headers: { 'Retry-After': 'soon' } }, { status: 429, body: 'x' }, { status: 429, body: 'x' })
        waits = []
        r = await run()
        assert.deepStrictEqual([server.reqs().length, waits, r.kind, r.halted, r.haltKind], [4, [1000, 3000, 9000], 'rateLimited', true, 'rateLimited'])
    })

    it('K5 403: 重試; 用盡重試即停止(halted); 重試後成功則不停止', async function() {
        //W7
        server.push({ status: 403, body: '<html>waf</html>' }, { status: 403, body: '<html>waf</html>' }, ok200())
        let r = await run()
        assert.deepStrictEqual([server.reqs().length, waits, r.kind, r.halted], [3, [1000, 3000], 'ok', false])
        server.reset()
        server.push({ status: 403, body: 'a' }, { status: 403, body: 'b' }, { status: 403, body: 'c' }, { status: 403, body: 'd' })
        waits = []
        r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind, r.httpStatus, r.halted, r.haltKind], [4, 'blocked', 403, true, 'blocked'])
    })

    it('K6 404、400、其餘4xx不重試: 404為notFound, 400之Data doesn\'t exist為noData, 其餘400為badRequest', async function() {
        //W8
        server.push({ status: 404, body: bodyErr('Not Found', 'No data found, symbol may be delisted') })
        let r = await run()
        assert.deepStrictEqual([server.reqs().length, waits, r.kind, r.httpStatus, r.code, r.halted], [1, [], 'notFound', 404, 'Not Found', false])
        //404而本文為HTML
        server.reset()
        server.push({ status: 404, body: '<html>nf</html>' })
        r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind, r.httpStatus, r.code], [1, 'notFound', 404, null])
        //400: 期間無資料
        server.reset()
        server.push({ status: 400, body: bodyErr('Bad Request', 'Data doesn\'t exist for startDate = 1, endDate = 2') })
        r = await run()
        assert.deepStrictEqual([server.reqs().length, waits, r.kind, r.httpStatus, r.code], [1, [], 'noData', 400, 'Bad Request'])
        //400: 其餘
        server.reset()
        server.push({ status: 400, body: bodyErr('Bad Request', 'Invalid input - start date cannot be after end date.') })
        r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind, r.httpStatus], [1, 'badRequest', 400])
        server.reset()
        server.push({ status: 400, body: 'plain' })
        r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind], [1, 'badRequest'])
        //401、410: httpError不重試
        for (let s of [401, 410, 418]) {
            server.reset()
            server.push({ status: s, body: 'x' })
            r = await run()
            assert.deepStrictEqual([server.reqs().length, r.kind, r.httpStatus, r.halted], [1, 'httpError', s, false], String(s))
        }
        //HTTP 2xx而chart.error為Not Found: notFound不重試
        server.reset()
        server.push({ status: 200, body: bodyErr('Not Found', 'x') })
        r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind, r.code], [1, 'notFound', 'Not Found'])
        assert.deepStrictEqual(waits, [])
    })

    it('K7 HTTP 2xx而回應不合格式(HTML頁面、缺meta、非物件、JSON為null或數字、空本體、204)視為invalidResponse並重試', async function() {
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
            { status: 200, body: bodyErr('Server Error', 'x') },
        ]
        for (let b of bads) {
            server.reset()
            waits = []
            server.push(b, b, b, b)
            let r = await run()
            assert.deepStrictEqual([server.reqs().length, waits, r.kind, r.halted, r.data], [4, [1000, 3000, 9000], 'invalidResponse', false, null], JSON.stringify(b).slice(0, 60))
        }
        //重試後成功
        server.reset()
        waits = []
        server.push({ status: 200, body: '<html>challenge</html>' }, ok200())
        let r = await run()
        assert.deepStrictEqual([server.reqs().length, waits, r.kind], [2, [1000], 'ok'])
    })

    it('K8 逾時: 不回應之請求於timeRequest後中止(不永久卡住)並重試; 標頭已到而本體不完者亦為逾時', async function() {
        //W7: 單一請求之逾時(自送出至收完回應, 含本體)
        server.push({ hang: true }, { hang: true })
        let t = Date.now()
        let r = await run(fo({ timeRequest: 300, retryTimes: 1 }))
        assert.deepStrictEqual([server.reqs().length, waits, r.kind, r.attempts, r.httpStatus], [2, [1000], 'timeout', 2, null])
        //防懸置之上限(真實時鐘): 兩次逾時各300毫秒, 遠小於30秒
        assert.ok(Date.now() - t < 20000)
        //標頭已送、本體不完(W16)
        server.reset()
        waits = []
        server.push({ status: 200, partial: '{"chart":' }, { status: 200, partial: '{"chart":' })
        r = await run(fo({ timeRequest: 300, retryTimes: 1 }))
        assert.deepStrictEqual([server.reqs().length, waits, r.kind, r.attempts, r.httpStatus], [2, [1000], 'timeout', 2, null])
    })

    it('K9 連線不到(埠未監聽)為network並重試(碼取自cause); 連線中斷(socket hang up)重試後可成功', async function() {
        //W8: 連線錯誤; W16: fetch之系統錯誤碼在err.cause.code
        let srv = http.createServer()
        await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
        let p = srv.address().port
        await new Promise((resolve) => srv.close(resolve))
        let r = await requestChart(`http://127.0.0.1:${p}/x`, fo({ retryTimes: 1 }))
        assert.deepStrictEqual([r.kind, r.httpStatus, r.code, r.attempts, waits, r.halted, r.data], ['network', null, 'ECONNREFUSED', 2, [1000], false, null])
        //切斷
        waits = []
        server.push({ destroy: true }, ok200())
        r = await run()
        assert.deepStrictEqual([server.reqs().length, waits, r.kind], [2, [1000], 'ok'])
        //Fetch禁用之埠(6000): 送出前即失敗(不連線), 為network(README寫明)
        waits = []
        r = await requestChart('http://127.0.0.1:6000/x', fo({ retryTimes: 0 }))
        assert.deepStrictEqual([r.kind, r.httpStatus, r.attempts, waits], ['network', null, 1, []])
    })

    it('K10 classifyResult之各類(純函數): 狀態、Retry-After、錯誤碼(cause.code優先)、跨來源', function() {
        let res = (status, data, headers = {}) => ({ response: { status, data, headers }, err: null, aborted: false })
        let okBody = body(makeResult(1))
        assert.deepStrictEqual(classifyResult(res(200, okBody)), { kind: 'ok', httpStatus: 200, code: null, retryAfter: null, retry: false })
        assert.strictEqual(classifyResult(res(299, okBody)).kind, 'ok')
        assert.strictEqual(classifyResult(res(200, '<html>')).kind, 'invalidResponse')
        assert.strictEqual(classifyResult(res(200, '<html>')).retry, true)
        assert.strictEqual(classifyResult(res(200, null)).kind, 'invalidResponse')
        assert.strictEqual(classifyResult(res(300, okBody)).kind, 'httpError') //3xx不算成功
        assert.deepStrictEqual(classifyResult(res(429, 'x', { 'retry-after': '5' })), { kind: 'rateLimited', httpStatus: 429, code: null, retryAfter: 5000, retry: true })
        assert.strictEqual(classifyResult(res(429, 'x', { 'retry-after': 5 })).retryAfter, 5000)
        assert.strictEqual(classifyResult(res(429, 'x', { 'retry-after': -5 })).retryAfter, null)
        assert.strictEqual(classifyResult(res(429, 'x', { 'retry-after': 1.5 })).retryAfter, null)
        assert.strictEqual(classifyResult(res(429, 'x', { 'retry-after': '-5' })).retryAfter, null)
        assert.strictEqual(classifyResult(res(429, 'x', { 'retry-after': '' })).retryAfter, null)
        assert.strictEqual(classifyResult(res(429, 'x', { 'retry-after': '5 5 5' })).retryAfter, null) //Date.parse會誤收之寫法
        assert.strictEqual(classifyResult(res(429, 'x', { 'retry-after': 'soon' })).retryAfter, null)
        assert.strictEqual(classifyResult(res(429, 'x', {})).retryAfter, null)
        assert.strictEqual(classifyResult(res(429, 'x', { 'retry-after': {} })).retryAfter, null)
        //過去之HTTP日期為0(不等待)
        assert.strictEqual(classifyResult(res(429, 'x', { 'retry-after': 'Thu, 01 Jan 2015 00:00:00 GMT' })).retryAfter, 0)
        assert.deepStrictEqual(classifyResult(res(403, 'x')), { kind: 'blocked', httpStatus: 403, code: null, retryAfter: null, retry: true })
        assert.deepStrictEqual(classifyResult(res(404, bodyErr('Not Found', 'd'))), { kind: 'notFound', httpStatus: 404, code: 'Not Found', retryAfter: null, retry: false })
        assert.deepStrictEqual(classifyResult(res(400, bodyErr('Bad Request', 'Data doesn\'t exist for x'))), { kind: 'noData', httpStatus: 400, code: 'Bad Request', retryAfter: null, retry: false })
        assert.strictEqual(classifyResult(res(400, bodyErr('Bad Request', 'Data doesn\'t'))).kind, 'badRequest') //只認完整前綴
        assert.strictEqual(classifyResult(res(400, bodyErr('Bad Request', 5))).kind, 'badRequest')
        assert.strictEqual(classifyResult(res(500, 'x')).retry, true)
        assert.strictEqual(classifyResult(res(499, 'x')).retry, false)
        assert.strictEqual(classifyResult(res(499, 'x')).kind, 'httpError')
        assert.strictEqual(classifyResult(res(500, bodyErr(5, 'x'))).code, null) //code非字串
        //錯誤碼: 套件之計時(aborted)與undici之連線、標頭、本體逾時皆為timeout; cause.code優先於code; axios專有之ECONNABORTED不再視為逾時
        let er = (err, aborted = false) => ({ response: null, err, aborted })
        assert.deepStrictEqual([...TIMEOUT_CODES].sort(), ['ETIMEDOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT'])
        for (let code of ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']) {
            assert.deepStrictEqual(classifyResult(er(new TypeError('fetch failed', { cause: { code } }))), { kind: 'timeout', httpStatus: null, code, retryAfter: null, retry: true }, code)
            assert.strictEqual(classifyResult(er({ code })).kind, 'timeout', code)
        }
        assert.strictEqual(classifyResult(er({ code: 'ECONNABORTED' })).kind, 'network')
        assert.strictEqual(classifyResult(er({ name: 'AbortError' }, true)).kind, 'timeout')
        assert.strictEqual(classifyResult(er({ code: 'ECONNRESET' })).kind, 'network')
        assert.deepStrictEqual(classifyResult(er({ code: 'ETIMEDOUT', cause: { code: 'ECONNRESET' } })), { kind: 'network', httpStatus: null, code: 'ECONNRESET', retryAfter: null, retry: true })
        assert.strictEqual(classifyResult(er({ code: 'ETIMEDOUT', cause: { code: 5 } })).kind, 'timeout') //cause.code非字串時取code
        assert.deepStrictEqual(classifyResult(er({ code: 5 })), { kind: 'network', httpStatus: null, code: null, retryAfter: null, retry: true })
        assert.strictEqual(classifyResult(er(new Error('x'))).retry, true)
        //跨來源(不論狀態): invalidResponse並重試
        for (let s of [200, 404, 429]) {
            assert.deepStrictEqual(classifyResult({ response: { status: s, headers: {}, data: null }, err: null, aborted: false, bodyFailed: false, crossOrigin: true }), { kind: 'invalidResponse', httpStatus: s, code: null, retryAfter: null, retry: true }, String(s))
        }
        //標頭已到而本體失敗: 429與403依狀態, 其餘依本體之錯誤
        let bf = (status, headers, err) => ({ response: { status, headers, data: null }, err, aborted: false, bodyFailed: true, crossOrigin: false })
        assert.deepStrictEqual(classifyResult(bf(429, { 'retry-after': '3' }, { cause: { code: 'UND_ERR_SOCKET' } })), { kind: 'rateLimited', httpStatus: 429, code: null, retryAfter: 3000, retry: true })
        assert.deepStrictEqual(classifyResult(bf(403, {}, { cause: { code: 'UND_ERR_SOCKET' } })), { kind: 'blocked', httpStatus: 403, code: null, retryAfter: null, retry: true })
        assert.deepStrictEqual(classifyResult(bf(500, {}, { cause: { code: 'UND_ERR_SOCKET' } })), { kind: 'network', httpStatus: null, code: 'UND_ERR_SOCKET', retryAfter: null, retry: true })
        assert.strictEqual(classifyResult(bf(200, {}, { cause: { code: 'UND_ERR_BODY_TIMEOUT' } })).kind, 'timeout')
    })

    it('K11 請求之節制: 任兩次請求之送出至少相隔timeInterval(注入之計時器與時鐘); 並行呼叫依序通過; 0為不節制', async function() {
        //W10: 預設700毫秒
        let clock = 1000000
        timers.now = () => clock
        timers.sleep = async (ms) => {
            waits.push(ms)
            clock += ms
        }
        let f = fo({ timeInterval: 700 })
        let traces = []
        let hooks = { onTrace: (e) => traces.push(e) }
        server.push(ok200(), ok200(), ok200(), ok200(), ok200(), ok200())
        //第1次: 無等待
        await run(f, hooks)
        assert.deepStrictEqual(waits, [])
        //第2次: 時鐘未前進 ⇒ 等700
        await run(f, hooks)
        assert.deepStrictEqual(waits, [700])
        //第3次: 距上次已200 ⇒ 等500
        clock += 200
        await run(f, hooks)
        assert.deepStrictEqual(waits, [700, 500])
        //第4次: 距上次已700 ⇒ 不等(恰為間隔)
        clock += 700
        await run(f, hooks)
        assert.deepStrictEqual(waits, [700, 500])
        //並行2次(緊接於上次送出之後): 依序通過, 各等700
        waits = []
        await Promise.all([run(f), run(f)])
        assert.deepStrictEqual(waits, [700, 700])
        assert.strictEqual(server.reqs().length, 6)
        //觀察回調: 節制等待以gate事件通知
        assert.deepStrictEqual(traces.filter((e) => e.type === 'gate').map((e) => e.ms), [700, 500])
        //0為不節制(且不更新上次送出之時刻)
        resetGate()
        waits = []
        server.push(ok200(), ok200(), ok200())
        await run(fo({ timeInterval: 0 }))
        await run(fo({ timeInterval: 0 }))
        assert.deepStrictEqual(waits, [])
        //不節制之請求不計入上次送出之時刻: 其後第一個節制之請求不必等
        await run(f)
        assert.deepStrictEqual(waits, [])
    })

    it('K12 重試亦經節制: 重試之等待後再送出時仍相隔至少timeInterval', async function() {
        //W10: 含重試
        let clock = 5000000
        timers.now = () => clock
        timers.sleep = async (ms) => {
            waits.push(ms)
            clock += ms
        }
        server.push({ status: 500, body: 'x' }, ok200())
        await run(fo({ timeInterval: 2500, timeRetry: 1000 }))
        //第1次送出於5000000; 重試等1000(時鐘5001000), 再送出前距上次僅1000 ⇒ 節制再等1500
        assert.deepStrictEqual(waits, [1000, 1500])
        assert.strictEqual(server.reqs().length, 2)
    })

    it('K13 觀察回調onTrace: 事件之次序與內容; 回調拋錯或非函數不影響結果', async function() {
        //以事件(不以時間)同步
        let evs = []
        server.push({ status: 500, body: 'x' }, ok200())
        await run(fo(), { onTrace: (e) => evs.push(e) })
        assert.deepStrictEqual(evs, [
            { type: 'attempt', n: 1 },
            { type: 'result', n: 1, kind: 'httpError', httpStatus: 500 },
            { type: 'retry', n: 1, ms: 1000, kind: 'httpError' },
            { type: 'attempt', n: 2 },
            { type: 'result', n: 2, kind: 'ok', httpStatus: 200 },
            { type: 'done', kind: 'ok', attempts: 2 },
        ])
        assert.ok(Object.isFrozen(evs[0]))
        //回調拋錯、回傳rejection、非函數
        for (let onTrace of [() => {
            throw new Error('boom')
        }, async () => {
            throw new Error('boom')
        }, 'x', 5, null]) {
            server.reset()
            server.push(ok200())
            let r = await run(fo(), { onTrace })
            assert.strictEqual(r.kind, 'ok')
        }
    })

    it('K14 onAttempt與log: 每次請求後呼叫onAttempt, 重試前呼叫log', async function() {
        let kinds = []
        let logs = []
        server.push({ status: 503, body: 'x' }, ok200())
        await run(fo(), { onAttempt: (response, c) => kinds.push([response && response.status, c.kind]), log: (m) => logs.push(m) })
        assert.deepStrictEqual(kinds, [[503, 'httpError'], [200, 'ok']])
        assert.deepStrictEqual(logs, ['retry 1/3 after 1000ms, kind[httpError] status[503]'])
    })

    it('K15 多個Retry-After(被接合為以逗號分隔之一串): 依文法逐項解析(日期內之逗號不切開), 略去不合之項, 取有效者之最長', async function() {
        //W16: 原型(axios)取第一個; fetch把兩行接合為'2, 3', 舊之解析判為無而只依退避
        server.push({ status: 429, body: 'x', headers: { 'Retry-After': ['2', '3'] } }, ok200())
        let r = await run()
        assert.deepStrictEqual(server.reqs().length, 2)
        assert.deepStrictEqual([waits, r.kind], [[3000], 'ok'])
        //純函數之各寫法
        let t0 = Date.parse('2026-01-01T00:00:00Z')
        timers.now = () => t0
        let ra = (v) => parseRetryAfter({ headers: { 'retry-after': v } })
        let cases = [
            ['2, 3', 3000],
            ['3, 2', 3000],
            ['3,2', 3000],
            ['3 ,\t2', 3000],
            ['Thu, 01 Jan 2026 00:00:05 GMT, 2', 5000],
            ['2, Thu, 01 Jan 2026 00:00:09 GMT', 9000],
            ['Thu, 01 Jan 2026 00:00:04 GMT, Thu, 01 Jan 2026 00:00:06 GMT', 6000],
            ['soon, 4', 4000],
            ['4, -1', 4000],
            ['4, 5 5', 4000],
            [', 6', 6000],
            ['7,', 7000],
            ['x, y', null],
            ['Thu, 32 Jan 2026 00:00:00 GMT', null], //格式合而日期不存在
            ['Thu, 32 Jan 2026 00:00:00 GMT, 2', 2000],
            ['Thu, 01 Jan 2026 00:00:05 GMTX, 1', 1000], //日期後接其他字元者該項不合
            [',', null],
            ['', null],
            ['0', 0],
        ]
        for (let [v, ms] of cases) {
            assert.strictEqual(ra(v), ms, JSON.stringify(v))
        }
    })

    it('K16 標頭已到而本體失敗: 429與403依狀態(保住Retry-After之等待與halted), 其餘依本體之錯誤為network', async function() {
        //W16
        server.push({ status: 429, partial: '{"chart":', cut: true, headers: { 'Retry-After': '7' } }, ok200())
        let r = await run()
        assert.deepStrictEqual([server.reqs().length, waits, r.kind], [2, [7000], 'ok'])
        //429之Retry-After超過上限: halted
        server.reset()
        waits = []
        server.push({ status: 429, partial: '{"chart":', cut: true, headers: { 'Retry-After': '120' } })
        r = await run()
        assert.deepStrictEqual([server.reqs().length, waits, r.kind, r.halted, r.haltKind], [1, [], 'rateLimited', true, 'rateLimited'])
        //403用盡重試: halted
        server.reset()
        waits = []
        let p403 = { status: 403, partial: '<html>', cut: true }
        server.push(p403, p403, p403, p403)
        r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind, r.httpStatus, r.halted, r.haltKind], [4, 'blocked', 403, true, 'blocked'])
        //429之本體懸置至逾時(aborted): 仍依狀態等Retry-After; 403之本體懸置: blocked
        server.reset()
        waits = []
        server.push({ status: 429, partial: '{"chart":', headers: { 'Retry-After': '5' } }, ok200())
        r = await run(fo({ timeRequest: 300 }))
        assert.deepStrictEqual([server.reqs().length, waits, r.kind], [2, [5000], 'ok'])
        server.end()
        server.reset()
        waits = []
        server.push({ status: 403, partial: '<html>' })
        r = await run(fo({ timeRequest: 300, retryTimes: 0 }))
        assert.deepStrictEqual([r.kind, r.httpStatus, r.halted], ['blocked', 403, true])
        server.end()
        //500與200之本體切斷: network(重試), 不為httpError或invalidResponse
        for (let s of [500, 200]) {
            server.reset()
            waits = []
            server.push({ status: s, partial: '{"chart":', cut: true }, ok200())
            r = await run()
            assert.deepStrictEqual([server.reqs().length, waits, r.kind], [2, [1000], 'ok'], String(s))
            server.reset()
            server.push({ status: s, partial: '{"chart":', cut: true })
            r = await run(fo({ retryTimes: 0 }))
            assert.deepStrictEqual([r.kind, r.httpStatus, r.code], ['network', null, 'UND_ERR_SOCKET'], String(s))
        }
    })

    it('K17 本體之編碼: gzip與BOM之JSON為ok; 壞之gzip為network並重試; Content-Type不影響JSON之解析', async function() {
        //W16: 同原型(axios)
        let okJson = body(makeResult(3))
        server.push({ gzip: okJson })
        let r = await run()
        assert.deepStrictEqual([r.kind, r.data.timestamp.length], ['ok', 3])
        server.reset()
        server.push({ raw: Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(JSON.stringify(okJson), 'utf8')]), headers: { 'Content-Type': 'application/json' } })
        r = await run()
        assert.deepStrictEqual([r.kind, r.data.timestamp.length], ['ok', 3])
        server.reset()
        server.push({ raw: Buffer.from(JSON.stringify(okJson), 'utf8'), headers: { 'Content-Type': 'text/html' } })
        r = await run()
        assert.strictEqual(r.kind, 'ok')
        //壞之gzip: 解壓失敗(本體之錯誤)
        let bad = { raw: Buffer.from('not a gzip stream'), headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' } }
        server.reset()
        waits = []
        server.push(bad, ok200())
        r = await run()
        assert.deepStrictEqual([server.reqs().length, waits, r.kind], [2, [1000], 'ok'])
        server.reset()
        server.push(bad)
        r = await run(fo({ retryTimes: 0 }))
        assert.deepStrictEqual([r.kind, r.code], ['network', 'Z_DATA_ERROR'])
    })

    it('K18 轉址: 同源者跟隨; 轉至不同源者判invalidResponse並重試; 300不跟隨(httpError); 301無Location為httpError; 超過20次為network', async function() {
        //W16: 跟隨後驗最終之網址與endpoint同源(主控裁示: 不同源判invalidResponse, 不靜默取用他處之資料)
        server.push({ location: '/v8/finance/chart/Y', status: 301 }, ok200())
        let r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind, r.attempts, waits], [2, 'ok', 1, []])
        assert.strictEqual(server.reqs()[1].url, '/v8/finance/chart/Y')
        //各種轉址之狀態皆跟隨
        for (let s of [302, 303, 307, 308]) {
            server.reset()
            server.push({ location: '/v8/finance/chart/Y', status: s }, ok200())
            r = await run()
            assert.deepStrictEqual([server.reqs().length, r.kind], [2, 'ok'], String(s))
        }
        //轉至不同源(另一個埠): 該源回200之合格資料亦判invalidResponse, 重試
        server.reset()
        server.push({ location: `${other.url}Z`, status: 302 }, { location: `${other.url}Z`, status: 302 })
        other.push(ok200(), ok200())
        r = await run(fo({ retryTimes: 1 }))
        assert.deepStrictEqual([server.reqs().length, other.reqs().length, r.kind, r.httpStatus, r.attempts, r.data, waits], [2, 2, 'invalidResponse', 200, 2, null, [1000]])
        //不同源而回404: 亦為invalidResponse(不當成無資料)
        server.reset()
        other.reset()
        server.push({ location: `${other.url}Z`, status: 302 })
        other.push({ status: 404, body: bodyErr('Not Found', 'x') })
        r = await run(fo({ retryTimes: 0 }))
        assert.deepStrictEqual([r.kind, r.httpStatus], ['invalidResponse', 404])
        //300: 不跟隨, 不重試
        server.reset()
        server.push({ location: '/v8/finance/chart/Y', status: 300 }, ok200())
        r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind, r.httpStatus, r.attempts], [1, 'httpError', 300, 1])
        //301無Location: 不重試
        server.reset()
        server.push({ location: null, status: 301 })
        r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind, r.httpStatus, r.attempts], [1, 'httpError', 301, 1])
        //20次轉址後之200為ok; 第21次轉址為network
        let reds = []
        for (let i = 1; i <= 21; i++) {
            reds.push({ location: `/v8/finance/chart/R${i}`, status: 301 })
        }
        server.reset()
        server.push(...reds.slice(0, 20), ok200())
        r = await run()
        assert.deepStrictEqual([server.reqs().length, r.kind], [21, 'ok'])
        server.reset()
        server.push(...reds)
        r = await run(fo({ retryTimes: 0 }))
        assert.deepStrictEqual([server.reqs().length, r.kind, r.httpStatus], [21, 'network', null])
    })

    it('K25 轉至不同源之回應: 取消其本體不等待完成——取消失敗、拋錯、沒有本體、永不完成者, 分類、重試與其後之請求皆同一般者, 不成為未處理之拒絕', async function() {
        //W16: 不同源判invalidResponse且不讀其本體; 取消之結果不影響分類, 亦不停住請求
        let realFetch = globalThis.fetch
        let unhandled = []
        let onUnhandled = (err) => {
            unhandled.push(err)
        }
        process.on('unhandledRejection', onUnhandled)
        let kinds = {
            ok: () => Promise.resolve(),
            reject: () => Promise.reject(new Error('cancel')),
            throw: () => {
                throw new Error('cancel')
            },
            none: null, //沒有本體
            never: () => new Promise(() => {}), //永不完成者置於最後: 停住時不影響前面各格
        }
        try {
            for (let [name, cancel] of Object.entries(kinds)) {
                let nCancel = 0
                globalThis.fetch = async (u, init) => {
                    let res = await realFetch(u, init)
                    if (new URL(res.url).origin === new URL(server.url).origin) {
                        return res
                    }
                    let free = res.body.cancel.bind(res.body)
                    if (cancel === null) {
                        free().catch(() => {}) //實際之連線仍釋出
                        Object.defineProperty(res, 'body', { value: null })
                        return res
                    }
                    Object.defineProperty(res.body, 'cancel', {
                        value: () => {
                            nCancel++
                            free().catch(() => {})
                            return cancel()
                        },
                    })
                    return res
                }
                server.reset()
                other.reset()
                waits = []
                server.push({ location: `${other.url}Z`, status: 302 }, { location: `${other.url}Z`, status: 302 }, ok200())
                other.push(ok200(), ok200())
                let timer = null
                let r = await Promise.race([
                    run(fo({ retryTimes: 1, timeRequest: 5000 })),
                    new Promise((resolve) => {
                        timer = setTimeout(() => resolve({ kind: `請求停住: ${name}` }), 3000)
                    }),
                ])
                clearTimeout(timer)
                assert.deepStrictEqual([r.kind, r.httpStatus, r.attempts, r.data, waits], ['invalidResponse', 200, 2, null, [1000]], name)
                assert.strictEqual(nCancel, cancel === null ? 0 : 2, `${name}: 每次各取消一次`)
                r = await run() //其後之請求照常
                assert.deepStrictEqual([r.kind, r.attempts], ['ok', 1], name)
            }
            await new Promise((resolve) => setImmediate(resolve))
            assert.strictEqual(unhandled.length, 0)
        }
        finally {
            globalThis.fetch = realFetch
            process.off('unhandledRejection', onUnhandled)
        }
    })

    it('K19 User-Agent: 只送可見之ASCII(1~256字元, 首尾非空白), 其餘改用預設(含控制字元或非Latin-1者原本會於送出前失敗而白白重試)', async function() {
        //W16
        let goods = ['a', 'my agent/1.0 (x; y)', 'x'.repeat(256), '~!@#']
        let bads = ['', ' ', ' x', 'x ', 'a\nb', 'a\rb', 'a\u0000b', '中文', 'café', 'x'.repeat(257), 5, null, {}, ['a']]
        for (let ua of goods) {
            server.reset()
            server.push(ok200())
            let r = await run(fo(), { userAgent: ua })
            assert.deepStrictEqual([r.kind, server.reqs()[0].headers['user-agent']], ['ok', ua], ua.slice(0, 20))
        }
        for (let ua of bads) {
            server.reset()
            server.push(ok200())
            let r = await run(fo(), { userAgent: ua })
            assert.deepStrictEqual([r.kind, r.attempts, server.reqs()[0].headers['user-agent']], ['ok', 1, 'Mozilla/5.0'], JSON.stringify(ua))
        }
    })

    it('K20 全域節制: 本套件之兩份模組(各自之requestChart)共用同一節制; 狀態置於globalThis之版本化鍵', async function() {
        //W18: 薄包裝之dist內嵌本套件時, 同一行程內有兩份模組, 模組層之狀態不能共用
        let rc2 = await import('../src/requestChart.mjs?copy=k20')
        assert.notStrictEqual(rc2.requestChart, requestChart)
        let clock = 7000000
        timers.now = () => clock
        timers.sleep = async (ms) => {
            waits.push(ms)
            clock += ms
        }
        let f = fo({ timeInterval: 700 })
        server.push(ok200(), ok200(), ok200())
        await requestChart(`${server.url}A`, f)
        await rc2.requestChart(`${server.url}B`, f) //另一份模組: 距上次0 ⇒ 等700
        assert.deepStrictEqual(waits, [700])
        clock += 300
        await requestChart(`${server.url}C`, f) //回到第一份: 距上次300 ⇒ 等400
        assert.deepStrictEqual(waits, [700, 400])
        //狀態之所在與形狀
        assert.strictEqual(GATE_KEY, Symbol.for('w-dwdata-yahoo.gate.v1'))
        let g = globalThis[GATE_KEY]
        assert.deepStrictEqual(Object.keys(g).sort(), ['chain', 'last'])
        assert.strictEqual(g.last, clock)
        assert.strictEqual(typeof g.chain.then, 'function')
        //另一份模組之resetGate亦重設同一狀態
        rc2.resetGate()
        assert.strictEqual(globalThis[GATE_KEY].last, -Infinity)
    })

    it('K21 節制之等待不超過timeInterval: 時鐘往回撥(上次送出之時刻在未來)時只等timeInterval', async function() {
        //W10(獨立複審F3: 原寫法於時鐘回撥1小時時等1小時)
        let clock = 9000000
        timers.now = () => clock
        timers.sleep = async (ms) => {
            waits.push(ms)
            clock += ms
        }
        let f = fo({ timeInterval: 700 })
        server.push(ok200(), ok200(), ok200())
        await run(f)
        clock -= 3600000 //往回撥1小時
        await run(f)
        assert.deepStrictEqual(waits, [700])
        //其後依新之時刻正常節制
        clock += 200
        await run(f)
        assert.deepStrictEqual(waits, [700, 500])
    })

    it('K22 Retry-After之HTTP日期: 不存在之日期、時分超出範圍、秒超過60、月名不合者為無效之項; 年份0000~9999照其值(過去為0); 閏年與閏秒、跨年', function() {
        //W16、W23: 日期以wsemi之istime驗(寬鬆之Date.parse把年份0000~0099當成1950~2049年、不存在之日期順延)
        let t0 = Date.parse('2026-01-01T00:00:00Z')
        timers.now = () => t0
        let ra = (v) => parseRetryAfter({ headers: { 'retry-after': v } })
        let cases = [
            //年份0000~0099為過去(不當成2000年代)
            ['Thu, 01 Jan 0000 00:00:00 GMT', 0],
            ['Thu, 01 Jan 0030 00:00:00 GMT', 0],
            ['Thu, 01 Jan 0049 00:00:00 GMT', 0],
            ['Thu, 01 Jan 0099 00:00:00 GMT', 0],
            ['Thu, 01 Jan 0049 00:00:00 GMT, 3', 3000],
            //不存在之日期
            ['Mon, 30 Feb 2026 00:00:00 GMT', null],
            ['Sun, 29 Feb 2026 00:00:00 GMT', null], //平年
            ['Thu, 31 Apr 2026 00:00:00 GMT', null],
            ['Thu, 00 Jan 2027 00:00:00 GMT', null],
            ['Mon, 30 Feb 2026 00:00:00 GMT, 5', 5000],
            //時分秒超出範圍
            ['Thu, 01 Jan 2026 24:00:00 GMT', null],
            ['Thu, 01 Jan 2026 00:60:00 GMT', null],
            ['Thu, 01 Jan 2026 00:00:61 GMT', null],
            ['Thu, 01 Jan 2026 00:00:99 GMT, 4', 4000],
            //月名: 只收RFC之寫法(區分大小寫)
            ['Thu, 01 jan 2026 00:00:05 GMT', null],
            ['Thu, 01 JAN 2026 00:00:05 GMT', null],
            ['Thu, 01 Xyz 2026 00:00:05 GMT', null],
            //有效之邊界: 閏秒、閏年之2月29日、年末、年份上限
            ['Thu, 01 Jan 2026 00:00:60 GMT', 60000],
            ['Tue, 29 Feb 2028 00:00:00 GMT', Date.parse('2028-02-29T00:00:00Z') - t0],
            ['Thu, 31 Dec 2026 23:59:59 GMT', Date.parse('2026-12-31T23:59:59Z') - t0],
            ['Fri, 31 Dec 9999 23:59:59 GMT', Date.parse('9999-12-31T23:59:59Z') - t0],
        ]
        for (let [v, ms] of cases) {
            assert.strictEqual(ra(v), ms, v)
        }
        //12個月名各對應其月份
        let names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
        for (let [i, name] of names.entries()) {
            let day = `2027-${String(i + 1).padStart(2, '0')}-15T12:34:56Z`
            assert.strictEqual(ra(`Wed, 15 ${name} 2027 12:34:56 GMT`), Date.parse(day) - t0, name)
        }
    })

    it('K23 重試之等待於次數很多時仍為有限值: timeRetry為0者一律為0; 其餘依3倍遞增至上限後固定於上限', async function() {
        //W7: 第i次重試前等timeRetry*3^(i-1), 每次不超過timeRetryMax; 次數多時3之次方超出可表示範圍
        let fail = (n) => Array.from({ length: n }, () => ({ status: 500, body: 'x' }))
        let evs = []
        let ls = []
        server.push(...fail(651))
        let r = await run(fo({ timeRetry: 0, retryTimes: 650 }), { onTrace: (e) => evs.push(e), log: (msg) => ls.push(msg) })
        assert.deepStrictEqual([r.attempts, waits.length, server.reqs().length], [651, 650, 651])
        assert.deepStrictEqual([...new Set(waits)], [0])
        assert.deepStrictEqual([...new Set(evs.filter((e) => e.type === 'retry').map((e) => e.ms))], [0])
        assert.strictEqual(ls[649], 'retry 650/650 after 0ms, kind[httpError] status[500]')
        //上限以內者為3之次方(各值手算), 其後固定於上限
        server.reset()
        waits = []
        server.push(...fail(24))
        await run(fo({ timeRetry: 1, timeRetryMax: 2147483647, retryTimes: 22 }))
        assert.deepStrictEqual(waits.slice(0, 5), [1, 3, 9, 27, 81])
        assert.deepStrictEqual(waits.slice(18), [387420489, 1162261467, 2147483647, 2147483647])
        //上限小於timeRetry或為0者即為上限
        for (let [timeRetryMax, ms] of [[7, 7], [0, 0]]) {
            server.reset()
            waits = []
            server.push(...fail(4))
            await run(fo({ timeRetry: 10, timeRetryMax }))
            assert.deepStrictEqual(waits, [ms, ms, ms])
        }
    })

    it('K24 timeRetry為0只使退避之等待為0: 429帶Retry-After者仍依其秒數等待, retry事件之ms為其值', async function() {
        //W7; README〈Options〉之timeRetry
        let evs = []
        let ls = []
        server.push({ status: 500, body: 'x' }, { status: 429, body: 'x' }, { status: 429, body: 'x', headers: { 'Retry-After': '7' } }, ok200())
        let r = await run(fo({ timeRetry: 0 }), { onTrace: (e) => evs.push(e), log: (msg) => ls.push(msg) })
        assert.strictEqual(r.kind, 'ok')
        assert.deepStrictEqual(evs.filter((e) => e.type === 'retry').map((e) => e.ms), [0, 0, 7000])
        assert.deepStrictEqual(waits, [0, 0, 7000])
        assert.ok(ls[2].includes('after 7000ms'), ls[2])
    })

})
