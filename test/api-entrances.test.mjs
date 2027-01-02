import assert from 'assert'
import fs from 'fs'
import path from 'path'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { resetGates } from 'w-dwdata-source/test/tools/resetGates.mjs'
import { getFetchOpts } from '../src/requestChart.mjs'
import WDwdataYahoo from '../src/WDwdataYahoo.mjs'
import createDwdata from '../src/createDwdata.mjs'
import fx from './tools/fixture.mjs'
import createFakeServer from './tools/fakeServer.mjs'
import { setClock, restoreClock } from './tools/fakeClock.mjs'
import { makeResult, body } from './tools/chartData.mjs'


//規格: sgud/rule/rulebook.md 之 W15(四入口一致: opt本身之判定、快照、各鍵讀一次)、W21(市場描述之接線)、原則4(所有入口一致)
//四入口各一接線案, 皆經真實之核心、真時鐘與本機假伺服器(接縫不用替身; E12除外)

let fdRoot = path.resolve('./test/_tmp/api-entrances')
let server = null
let logReal = console.log

let ok200 = () => ({ status: 200, body: body(makeResult(3)) })

//getOptReaderReset, 重設wsemi之警告去重表(同一tag與鍵每行程只警告一次)
let getOptReaderReset = () => {
    getOptReader.resetWarned()
}

let rejected = async (p) => {
    try {
        await p
    }
    catch (err) {
        return err
    }
    assert.fail('Missing expected rejection')
}

//waitDone, 等syncData之第1輪結束(以事件同步)
let waitDone = (opt) => {
    let resolve = null
    let p = new Promise((_resolve) => {
        resolve = _resolve
    })
    opt.onTrace = (e) => {
        if (e.type === 'syncDone') {
            resolve(e)
        }
    }
    return p
}


describe('api-entrances', function() {

    before(async function() {
        server = await createFakeServer()
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    beforeEach(function() {
        server.reset()
        console.log = logReal
        resetGates()
    })

    afterEach(function() {
        console.log = logReal
    })

    after(async function() {
        restoreClock()
        console.log = logReal
        resetGates()
        await server.close()
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    it('E1 WDwdataYahoo(): 回傳四入口; getCode與下載之網址用通用規則之代號(轉大寫, 不補後綴)', async function() {
        let d = WDwdataYahoo()
        assert.deepStrictEqual(Object.keys(d), ['downloadData', 'saveData', 'syncData', 'getCode'])
        assert.strictEqual(d.getCode('brk-b'), 'BRK-B')
        server.push(ok200())
        let rows = await d.downloadData('^gspc', '2020-01-02', '2020-01-04', { endpoint: server.url, timeInterval: 0 })
        assert.strictEqual(rows.length, 3)
        assert.ok(server.reqs()[0].url.startsWith('/v8/finance/chart/%5EGSPC?period1='), server.reqs()[0].url)
    })

    it('E2 四入口之接線(測試市場, 會補後綴與讀專屬鍵): 網址之代號段、檔名、回傳之code皆為正規化後之代號', async function() {
        let d = createDwdata(fx.market)
        let base = { endpoint: server.url, timeInterval: 0, fdData: fdRoot, board: 'TB' }
        //getCode
        assert.strictEqual(d.getCode('1234', { board: 'TB' }), '1234.TB')
        //downloadData
        server.push(ok200())
        let rows = await d.downloadData('1234', '2020-01-02', '2020-01-04', base)
        assert.strictEqual(rows.length, 3)
        assert.ok(server.reqs()[0].url.startsWith('/v8/finance/chart/1234.TB?'), server.reqs()[0].url)
        //saveData
        server.push(ok200())
        let res = await d.saveData('e2', '1234', base)
        assert.deepStrictEqual([res.status, res.code, res.fp], ['saved', '1234.TB', path.join(fdRoot, 'e2', '1234.TB.json')])
        assert.ok(server.reqs()[1].url.startsWith('/v8/finance/chart/1234.TB?'))
        //syncData
        server.push(ok200())
        let opt = { ...base }
        let done = waitDone(opt)
        let p = d.syncData('e2s', '1234', opt)
        p.run()
        let e = await done
        p.stop()
        assert.strictEqual(e.status, 'saved')
        assert.ok(fs.existsSync(path.join(fdRoot, 'e2s', '1234.TB.json')))
        assert.ok(server.reqs()[2].url.startsWith('/v8/finance/chart/1234.TB?'))
        assert.strictEqual(server.reqs().length, 3)
    })

    it('E3 opt本身不可讀或非一般物件(V4丙): 有嚴格鍵者皆以同一訊息拒絕(downloadData、saveData、syncData於最前; getCode經市場之專屬嚴格鍵), 不連網、不建夾; 市場無嚴格鍵者getCode視為未給', async function() {
        //使用者2026-11-30裁示丙(dspec V4)、原則4
        let d = createDwdata(fx.market)
        let MSG = 'invalid opt: must be a readable object'
        let p = Proxy.revocable({}, {})
        p.revoke()
        for (let opt of [5, 'x', true, [], () => {}, p.proxy, new Date()]) {
            assert.throws(() => d.getCode('1234', opt), (err) => err.message === MSG)
            assert.throws(() => d.syncData('e3', '1234', opt), (err) => err.message === MSG)
            //Promise之入口不同步拋
            let pr = d.downloadData('1234', '2020-01-02', '2020-01-03', opt)
            assert.ok(pr instanceof Promise)
            assert.strictEqual((await rejected(pr)).message, MSG)
            let ps = d.saveData('e3', '1234', opt)
            assert.ok(ps instanceof Promise)
            assert.strictEqual((await rejected(ps)).message, MSG)
            //opt之判定先於一般參數
            assert.strictEqual((await rejected(d.downloadData('BAD', 'x', 'y', opt))).message, MSG)
            assert.throws(() => d.syncData('', 'BAD', opt), (err) => err.message === MSG)
            assert.strictEqual((await rejected(d.saveData('', 'BAD', opt))).message, MSG)
            //市場無專屬之嚴格鍵(通用之Yahoo代號規則): getCode不讀嚴格鍵, opt視為未給; 其餘三入口仍拒
            let y = WDwdataYahoo()
            assert.strictEqual(y.getCode('aapl', opt), 'AAPL')
            assert.throws(() => y.syncData('e3', 'AAPL', opt), (err) => err.message === MSG)
            assert.strictEqual((await rejected(y.downloadData('AAPL', '2020-01-02', '2020-01-03', opt))).message, MSG)
            //其次序: 三入口於最前拒(市場不讀嚴格鍵時, 亦先於name與timeStart之檢測)
            assert.strictEqual((await rejected(y.downloadData('AAPL', 'x', 'y', opt))).message, MSG)
            assert.throws(() => y.syncData('', 'AAPL', opt), (err) => err.message === MSG)
            assert.strictEqual((await rejected(y.saveData('', 'AAPL', opt))).message, MSG)
        }
        //undefined與null視為未給
        for (let opt of [undefined, null]) {
            assert.strictEqual(d.getCode('1234', opt), '1234.TA')
        }
        assert.strictEqual(server.reqs().length, 0)
        assert.strictEqual(fs.existsSync(path.join(fdRoot, 'e3')), false)
    })

    it('E4 每入口每鍵只讀一次(快照): 以計數之存取器驗各入口; 讀取拋錯之嚴格鍵先於連網即拒', async function() {
        //V11、K4: 原型之saveData讀useShowLog三次、market兩次; syncData每輪重讀
        let d = createDwdata(fx.market)
        let mk = (extra = {}) => {
            let counts = {}
            let opt = {}
            let vals = { endpoint: server.url, timeInterval: 0, fdData: fdRoot, board: 'TA', useShowLog: false, retryTimes: 0, dayStart: '1900-01-01', userAgent: 'agent-e4', debug: false, funLog: null, ...extra }
            for (let [k, v] of Object.entries(vals)) {
                counts[k] = 0
                Object.defineProperty(opt, k, {
                    enumerable: true,
                    get: () => {
                        counts[k]++
                        return v
                    },
                })
            }
            return { opt, counts }
        }
        let allOne = (counts, keys) => keys.every((k) => counts[k] === 1)
        let read = (counts) => Object.keys(counts).filter((k) => k !== 'funLog') //funLog只於debug為true時才讀(V11, 見E8)
        //downloadData
        let a = mk({ onTrace: null })
        server.push(ok200())
        await d.downloadData('1234', '2020-01-02', '2020-01-04', a.opt)
        assert.ok(allOne(a.counts, ['endpoint', 'timeInterval', 'board', 'useShowLog', 'retryTimes', 'userAgent', 'debug', 'onTrace']), JSON.stringify(a.counts))
        assert.strictEqual(server.reqs()[0].headers['user-agent'], 'agent-e4')
        assert.deepStrictEqual([a.counts.fdData, a.counts.dayStart, a.counts.funLog], [0, 0, 0]) //下載不讀存檔之鍵
        //saveData
        let b = mk({ onTrace: null })
        server.push(ok200())
        await d.saveData('e4', '1234', b.opt)
        assert.ok(allOne(b.counts, read(b.counts)), JSON.stringify(b.counts))
        //syncData: 建立時讀一次, 其後各輪不再讀
        let c = mk({ timeSyncInterval: 10 })
        server.push(ok200(), ok200())
        let wait2 = new Promise((resolve) => {
            Object.defineProperty(c.opt, 'onTrace', {
                value: (e) => {
                    if (e.type === 'syncDone' && e.n === 2) {
                        resolve()
                    }
                },
            })
        })
        let task = d.syncData('e4s', '1234', c.opt)
        let snapshot = { ...c.counts }
        assert.ok(allOne(snapshot, read(snapshot)), JSON.stringify(snapshot))
        task.run()
        await wait2
        task.stop()
        assert.deepStrictEqual(c.counts, snapshot)
        //getCode
        let e = mk()
        d.getCode('1234', e.opt)
        assert.strictEqual(e.counts.board, 1)
        assert.strictEqual(e.counts.endpoint, 0)
        //讀取拋錯之嚴格鍵: 四入口皆拒, 不連網
        server.reset()
        for (let k of ['endpoint', 'useEvents', 'useOpenBar', 'board']) {
            let g = { timeInterval: 0, fdData: fdRoot }
            Object.defineProperty(g, k, {
                get: () => {
                    throw new Error('boom')
                },
            })
            let msg = (await rejected(d.downloadData('1234', '2020-01-02', '2020-01-03', g))).message
            assert.ok(msg.startsWith(`invalid opt.${k}: must be `), msg)
            assert.strictEqual((await rejected(d.saveData('e4x', '1234', g))).message, msg)
            assert.throws(() => d.syncData('e4x', '1234', g), (err) => err.message === msg)
        }
        assert.strictEqual(server.reqs().length, 0)
        assert.strictEqual(fs.existsSync(path.join(fdRoot, 'e4x')), false)
    })

    it('E5 不改寫呼叫端之opt(V9); 兩個以不同市場描述建立之工廠互不影響', async function() {
        let d1 = createDwdata(fx.market)
        let d2 = WDwdataYahoo()
        let opt = { endpoint: server.url, timeInterval: 0, board: 'TB' }
        let before = JSON.stringify(opt)
        server.push(ok200(), ok200())
        await d1.downloadData('1234', '2020-01-02', '2020-01-03', opt)
        assert.strictEqual(JSON.stringify(opt), before)
        assert.ok(Object.isExtensible(opt))
        //通用規則不讀board(非其optKeys), 1234原樣送出
        await d2.downloadData('1234', '2020-01-02', '2020-01-03', opt)
        assert.ok(server.reqs()[0].url.startsWith('/v8/finance/chart/1234.TB?'))
        assert.ok(server.reqs()[1].url.startsWith('/v8/finance/chart/1234?'))
    })

    it('E7 檢測之次序: 嚴格鍵依endpoint、useEvents、useOpenBar、dayStart、fdData; 執行參數之debug警告晚於嚴格鍵之拒絕(拒絕時funLog未被呼叫); 四入口一致', async function() {
        //W9、原則4(獨立複審F1、F2)
        getOptReaderReset()
        let d = createDwdata(fx.market)
        let pairs = [
            [{ endpoint: 'x', useEvents: 'x' }, 'endpoint'],
            [{ useEvents: 'x', useOpenBar: 'x' }, 'useEvents'],
            [{ useOpenBar: 'x', dayStart: 'x' }, 'useOpenBar'],
            [{ dayStart: 'x', fdData: '' }, 'dayStart'],
        ]
        for (let [x, k] of pairs) {
            let opt = { timeInterval: 0, fdData: fdRoot, ...x }
            let ms = (await rejected(d.saveData('e7', '1234', opt))).message
            assert.ok(ms.startsWith(`invalid opt.${k}: must be `), ms)
            assert.throws(() => d.syncData('e7', '1234', opt), (err) => err.message === ms)
            if (k !== 'dayStart') {
                assert.strictEqual((await rejected(d.downloadData('1234', '2020-01-02', '2020-01-03', opt))).message, ms)
            }
        }
        //debug: 無效之執行參數(retryTimes)與無效之嚴格鍵(endpoint)並存 ⇒ 拒絕, 且funLog一次都沒被呼叫
        let logs = []
        let opt = { debug: true, funLog: (m) => logs.push(m), retryTimes: 'bad', endpoint: 'x', fdData: fdRoot }
        await rejected(d.downloadData('1234', '2020-01-02', '2020-01-03', opt))
        await rejected(d.saveData('e7', '1234', opt))
        assert.throws(() => d.syncData('e7', '1234', opt))
        assert.deepStrictEqual(logs, [])
        //嚴格鍵有效時: 警告經funLog(固定詞彙, 前綴為市場描述之pkg)
        server.push(ok200())
        await d.downloadData('1234', '2020-01-02', '2020-01-03', { ...opt, endpoint: server.url, timeInterval: 0 })
        assert.deepStrictEqual(logs, ['[w-dwdata-yahoo-test downloadData] invalid opt.retryTimes: must be a non-negative integer, using default 3'])
        assert.strictEqual(fs.existsSync(path.join(fdRoot, 'e7')), false)
        getOptReaderReset()
    })

    it('E8 讀取之次序: debug晚於全部業務鍵(含市場專屬之鍵), funLog只於debug為true時才讀且在最後; 四入口與getFetchOpts一致, 讀取之鍵即README選項表所列之適用', async function() {
        //dspec V11、W15
        let ALL = ['endpoint', 'useEvents', 'useOpenBar', 'dayStart', 'fdData', 'userAgent', 'retryTimes', 'timeRetry', 'timeRetryMax', 'timeRequest', 'timeInterval', 'timeSyncInterval', 'useShowLog', 'onTrace', 'board', 'debug', 'funLog']
        let vals = { endpoint: server.url, fdData: fdRoot, timeInterval: 0, retryTimes: 0 }
        let d = createDwdata(fx.market)
        let runOne = async (fn, debug) => {
            let order = []
            let opt = {}
            for (let k of ALL) {
                Object.defineProperty(opt, k, {
                    enumerable: true,
                    get: () => {
                        order.push(k)
                        return k === 'debug' ? debug : vals[k]
                    },
                })
            }
            await fn(opt)
            return order
        }
        //README之選項表: 鍵 -> 適用之入口('全部'為四入口)
        let applies = {}
        let text = fs.readFileSync(path.resolve('./README.md'), 'utf8')
        for (let line of text.slice(text.indexOf('\n## Options'), text.indexOf('\n## saveData')).split('\n')) {
            let c = line.split('|').map((v) => v.trim())
            if (c.length > 5 && c[1].startsWith('`')) {
                for (let [, k] of c[1].matchAll(/`(\w+)`/g)) {
                    applies[k] = c[3] === '全部' ? ['getCode', 'downloadData', 'saveData', 'syncData'] : [...c[3].matchAll(/`(\w+)`/g)].map((m) => m[1])
                }
            }
        }
        assert.deepStrictEqual(Object.keys(applies).sort(), ALL.filter((k) => k !== 'board').sort())
        server.push({ status: 404, body: 'x' }, { status: 404, body: 'x' }, { status: 404, body: 'x' }, { status: 404, body: 'x' })
        let fns = {
            getCode: (opt) => d.getCode('1234', opt),
            downloadData: (opt) => d.downloadData('1234', '2020-01-02', '2020-01-03', opt),
            saveData: (opt) => d.saveData('e8', '1234', opt),
            syncData: (opt) => d.syncData('e8', '1234', opt),
        }
        for (let [name, fn] of Object.entries(fns)) {
            let keys = Object.keys(applies).filter((k) => applies[k].includes(name) && k !== 'debug' && k !== 'funLog')
            let order = await runOne(fn, false)
            assert.deepStrictEqual(order.slice(0, -1).sort(), [...keys, 'board'].sort(), name)
            assert.strictEqual(order[order.length - 1], 'debug', name)
            let order2 = await runOne(fn, true)
            assert.deepStrictEqual(order2, [...order, 'funLog'], name)
        }
        //getFetchOpts(內部)
        let FO = ['retryTimes', 'timeRetry', 'timeRetryMax', 'timeRequest', 'timeInterval']
        assert.deepStrictEqual(await runOne(getFetchOpts, false), [...FO, 'debug'])
        assert.deepStrictEqual(await runOne(getFetchOpts, true), [...FO, 'debug', 'funLog'])
    })

    it('E10 市場描述之optKeys含debug或funLog: 讀取之次序與次數不變(debug在業務鍵之後, funLog只於debug為true時才讀且在最後, 各一次); 四入口一致', async function() {
        //W15、W21
        let vals = { endpoint: server.url, fdData: fdRoot, timeInterval: 0, retryTimes: 0 }
        let fnsOf = (optKeys) => {
            let d = createDwdata({ ...fx.market, optKeys })
            return {
                getCode: (opt) => d.getCode('1234', opt),
                downloadData: (opt) => d.downloadData('1234', '2020-01-02', '2020-01-03', opt),
                saveData: (opt) => d.saveData('e10', '1234', opt),
                syncData: (opt) => d.syncData('e10', '1234', opt),
            }
        }
        let orderOf = async (fn, debug) => {
            let order = []
            let opt = {}
            for (let k of ['endpoint', 'fdData', 'timeInterval', 'retryTimes', 'onTrace', 'board', 'debug', 'funLog']) {
                Object.defineProperty(opt, k, {
                    enumerable: true,
                    get: () => {
                        order.push(k)
                        return k === 'debug' ? debug : vals[k]
                    },
                })
            }
            server.push({ status: 404, body: 'x' })
            await fn(opt)
            return order
        }
        for (let optKeys of [['funLog', 'debug', 'board'], ['board', 'funLog'], ['debug', 'board']]) {
            for (let name of ['getCode', 'downloadData', 'saveData', 'syncData']) {
                for (let debug of [undefined, false, true]) {
                    server.reset()
                    let base = await orderOf(fnsOf(['board'])[name], debug)
                    server.reset()
                    let got = await orderOf(fnsOf(optKeys)[name], debug)
                    let label = `${optKeys.join()} ${name} ${debug}`
                    assert.deepStrictEqual(got, base, label)
                    assert.deepStrictEqual(got.slice(got.indexOf('debug')), debug === true ? ['debug', 'funLog'] : ['debug'], label)
                }
            }
        }
    })

    it('E9 getCode與getFetchOpts之debug警告: 前綴為「pkg 函數名」', function() {
        //W9: 執行參數無效時經funLog警告; W21: pkg為getOptReader之前綴(加函數名)
        getOptReaderReset()
        let logs = []
        let opt = { n: 'bad', retryTimes: 'bad', debug: true, funLog: (m) => logs.push(m) }
        let d = createDwdata({
            pkg: 'w-dwdata-yahoo-test',
            optKeys: ['n'],
            normalizeSymbol: (symbol, view) => {
                view.rd.int('n', 1, { use: 'count' }, 'a non-negative integer')
                return symbol
            },
        })
        assert.strictEqual(d.getCode('AAPL', opt), 'AAPL')
        assert.strictEqual(getFetchOpts(opt).retryTimes, 3)
        assert.deepStrictEqual(logs, [
            '[w-dwdata-yahoo-test getCode] invalid opt.n: must be a non-negative integer, using default 1',
            '[w-dwdata-yahoo getFetchOpts] invalid opt.retryTimes: must be a non-negative integer, using default 3',
        ])
        getOptReaderReset()
    })

    it('E11 downloadData、saveData、syncData之debug警告: 前綴各為「pkg 函數名」', async function() {
        //W9、W21; 執行參數無效時之警告標明由哪個入口發出
        getOptReaderReset()
        let logs = []
        let opt = { endpoint: server.url, fdData: fdRoot, timeInterval: 0, retryTimes: 0, useShowLog: 'bad', debug: true, funLog: (m) => logs.push(m) }
        let d = createDwdata(fx.market)
        server.push({ status: 404, body: 'x' }, { status: 404, body: 'x' })
        await d.downloadData('1234', '2020-01-02', '2020-01-03', opt)
        await d.saveData('e11', '1234', opt)
        d.syncData('e11', '1234', opt)
        assert.deepStrictEqual(logs, ['downloadData', 'saveData', 'syncData'].map((fn) => `[${fx.pkg} ${fn}] invalid opt.useShowLog: must be a boolean, using default false`))
        getOptReaderReset()
    })

    it('E12 執行參數之極值與無效值(極大、Infinity、NaN、負數、字串等): downloadData、saveData、syncData皆不拋錯而照常執行', async function() {
        //W9、W25: 範圍內者依其值, 其餘改用預設; 底層之設定範圍較窄者先夾住
        let keys = ['retryTimes', 'timeRetry', 'timeRetryMax', 'timeRequest', 'timeInterval', 'timeSyncInterval', 'userAgent', 'useShowLog']
        let vals = [1e300, Number.MAX_SAFE_INTEGER, 4294967296, 4294967295, 2147483648, 2147483647, 300001, 300000, Infinity, -Infinity, NaN, -1, 1.5, '', 'x', '2147483647', '4294967295', '-5', true, {}, [], 5n, Symbol('x')]
        let d = createDwdata(fx.market)
        console.log = () => {} //useShowLog為true之格會印出
        for (let k of keys) {
            for (let v of vals) {
                let c = setClock() //各格之節制互不影響
                let label = `${k} ${String(v)}`
                let opt = { endpoint: server.url, fdData: fdRoot, [k]: v, onTrace: c.trace() }
                server.reset()
                server.push(ok200())
                assert.strictEqual((await d.downloadData('1234', '2020-01-02', '2020-01-04', opt)).length, 3, label)
                setClock()
                server.push(ok200())
                assert.strictEqual((await d.saveData('e12', '1234', opt)).status, 'saved', label)
                setClock()
                server.push(ok200())
                let optSync = { ...opt }
                let done = waitDone(optSync)
                let p = d.syncData('e12s', '1234', optSync)
                p.run()
                assert.strictEqual((await done).status, 'saved', label)
                p.stop()
                assert.strictEqual(server.reqs().length, 3, label)
            }
        }
        restoreClock()
    })

    it('E6 工廠之市場描述無效即同步拋錯(未建立任何入口)', function() {
        assert.throws(() => createDwdata(5), (err) => err.message === 'invalid market: must be a readable object')
        assert.throws(() => createDwdata({ pkg: 'A', normalizeSymbol: () => 'X' }), (err) => err.message === 'invalid market.pkg: must be a lowercase package name of at most 49 characters')
        assert.throws(() => createDwdata({ pkg: 'a', optKeys: [1], normalizeSymbol: () => 'X' }), (err) => err.message === 'invalid market.optKeys: must be an array of non-empty strings')
        assert.throws(() => createDwdata({ pkg: 'a' }), (err) => err.message === 'invalid market.normalizeSymbol: must be a function')
    })

})
