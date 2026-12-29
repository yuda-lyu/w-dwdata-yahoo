import assert from 'assert'
import vm from 'vm'
import { MSG_SYMBOL, toYahooSymbol, normalizeYahooSymbol, YAHOO_MARKET } from '../src/yahooSymbol.mjs'
import createDwdata, { checkMarket, normalizeCode } from '../src/createDwdata.mjs'
import WDwdataYahoo from '../src/WDwdataYahoo.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { makeView } from '../src/opts.mjs'
import fx from './tools/fixture.mjs'


//規格: sgud/rule/rulebook.md 之 W22(通用之Yahoo代號規則)、W21(市場描述之契約: 形狀、讀取一次、normalizeSymbol之呼叫與回傳另驗)

let MSG_MARKET = 'invalid market: must be a readable object'
let MSG_RET = 'invalid market.normalizeSymbol: must return a normalized Yahoo symbol'

//revoked, 已撤銷之Proxy
let revoked = () => {
    let p = Proxy.revocable({}, {})
    p.revoke()
    return p.proxy
}

//mkt, 以通用規則為基礎之市場描述, 可覆寫各鍵
let mkt = (x = {}) => ({ pkg: 'w-test', optKeys: [], normalizeSymbol: (s) => normalizeYahooSymbol(s), ...x })

//view0, 無專屬鍵之視圖
let view0 = () => makeView(getOptReader('t', {}), [])


describe('unit-yahooSymbol', function() {

    it('Y1 通用之代號規則: 收各類Yahoo代號並轉大寫, 不補後綴、不改股別之寫法', function() {
        //W22
        let goods = [
            ['AAPL', 'AAPL'], ['aapl', 'AAPL'], ['BRK-B', 'BRK-B'], ['brk.b', 'BRK.B'], ['2330.TW', '2330.TW'], ['6488.two', '6488.TWO'],
            ['^GSPC', '^GSPC'], ['^twii', '^TWII'], ['EURUSD=X', 'EURUSD=X'], ['GC=F', 'GC=F'], ['M&M.NS', 'M&M.NS'], ['0050', '0050'],
            ['A', 'A'], ['A.B.C.D', 'A.B.C.D'], ['X'.repeat(24), 'X'.repeat(24)], ['^A', '^A'], ['BTC-USD', 'BTC-USD'], ['7203.T', '7203.T'],
        ]
        for (let [s, r] of goods) {
            assert.strictEqual(normalizeYahooSymbol(s), r, s)
            assert.strictEqual(toYahooSymbol(s), r, s)
            assert.strictEqual(toYahooSymbol(r), r, s) //冪等
        }
    })

    it('Y2 通用之代號規則: 不合者拋固定訊息(不帶輸入值)', function() {
        assert.strictEqual(MSG_SYMBOL, 'invalid symbol: must be a Yahoo symbol like \'AAPL\', \'BRK-B\', \'2330.TW\' or \'^GSPC\'')
        let bads = [
            '', ' ', 'X'.repeat(25), 'A.B.C.D.E', '^', '^^A', 'A^', '.A', 'A.', 'A..B', 'A-', '-A', '=X', 'A B', ' A', 'A\n', 'A/B', 'A\\B', 'A?b', 'A#', 'A%20',
            'ÄPPLE', 'ＡＰＰＬ', 'ı', 'A_B', 'A:B', 'A*B', 'SECRET/x?y', null, undefined, 5, {}, [], ['A'], true, Object('AAPL'),
        ]
        for (let s of bads) {
            assert.strictEqual(toYahooSymbol(s), null, JSON.stringify(s))
            assert.throws(() => normalizeYahooSymbol(s), (err) => err.message === MSG_SYMBOL, JSON.stringify(s))
        }
        //預設之市場描述
        assert.deepStrictEqual(Object.keys(YAHOO_MARKET), ['pkg', 'optKeys', 'normalizeSymbol'])
        assert.deepStrictEqual([YAHOO_MARKET.pkg, YAHOO_MARKET.optKeys], ['w-dwdata-yahoo', []])
        assert.strictEqual(WDwdataYahoo().getCode('brk-b'), 'BRK-B')
        assert.throws(() => WDwdataYahoo().getCode('A B'), (err) => err.message === MSG_SYMBOL)
    })

    it('Y3 市場描述之形狀: 須為可讀之一般物件, 各鍵為自有之資料屬性(不讀繼承鍵; 存取器與讀取拋錯即拒)', function() {
        //W21; 工廠同步拋錯
        class K {}
        let getProtoThrows = new Proxy(mkt(), {
            getPrototypeOf: () => {
                throw new Error('boom')
            },
        })
        let gopdThrows = new Proxy(mkt(), {
            getOwnPropertyDescriptor: () => {
                throw new Error('boom')
            },
        })
        let withGetter = mkt()
        Object.defineProperty(withGetter, 'pkg', { enumerable: true, get: () => 'w-test' })
        for (let m of [undefined, null, 5, 'x', true, [], () => {}, new K(), Object.create(mkt()), revoked(), getProtoThrows, gopdThrows, withGetter]) {
            assert.throws(() => createDwdata(m), (err) => err.message === MSG_MARKET, String(typeof m))
        }
        //繼承之鍵不讀: Object.prototype被加上normalizeSymbol時亦視為未給
        Object.prototype.normalizeSymbol = () => 'AAPL' // eslint-disable-line no-extend-native
        try {
            assert.throws(() => checkMarket({ pkg: 'w-test', optKeys: [] }), (err) => err.message === 'invalid market.normalizeSymbol: must be a function')
        }
        finally {
            delete Object.prototype.normalizeSymbol
        }
        //可讀之Proxy與無原型物件可用
        let n = Object.assign(Object.create(null), mkt())
        assert.strictEqual(checkMarket(n).pkg, 'w-test')
        assert.strictEqual(checkMarket(new Proxy(mkt(), {})).pkg, 'w-test')
        //他realm之一般物件亦可用(判定為wsemi之isPlainObj)
        let realm = vm.runInNewContext('({ pkg: "w-realm", optKeys: [], normalizeSymbol: (s) => String(s).toUpperCase() })')
        assert.strictEqual(createDwdata(realm).getCode('abc'), 'ABC')
        //各鍵只讀一次, 快照後凍結, 不受其後改動影響
        let cnt = 0
        let src = mkt()
        let px = new Proxy(src, {
            getOwnPropertyDescriptor: (t, k) => {
                cnt++
                return Reflect.getOwnPropertyDescriptor(t, k)
            },
        })
        let m = checkMarket(px)
        assert.strictEqual(cnt, 3)
        assert.ok(Object.isFrozen(m) && Object.isFrozen(m.optKeys))
        src.pkg = 'changed'
        assert.strictEqual(m.pkg, 'w-test')
    })

    it('Y4 市場描述之各鍵: pkg之格式與長度、optKeys(可省略)為非空字串之陣列(讀一次之副本)、normalizeSymbol為函數', function() {
        let MSG_PKG = 'invalid market.pkg: must be a lowercase package name of at most 49 characters'
        let MSG_KEYS = 'invalid market.optKeys: must be an array of non-empty strings'
        for (let pkg of ['w-dwdata-twstock', 'a', '0x', 'a'.repeat(49), 'w-a-b-']) {
            assert.strictEqual(checkMarket(mkt({ pkg })).pkg, pkg)
        }
        for (let pkg of ['', 'a'.repeat(50), 'W-A', '-a', 'a b', 'a_b', 'a.b', 'é', 5, null, undefined]) {
            assert.throws(() => checkMarket(mkt({ pkg })), (err) => err.message === MSG_PKG, JSON.stringify(pkg))
        }
        //optKeys
        let m0 = mkt()
        delete m0.optKeys
        assert.deepStrictEqual(checkMarket(m0).optKeys, [])
        assert.deepStrictEqual(checkMarket(mkt({ optKeys: undefined })).optKeys, [])
        let src = ['market', 'x']
        let m1 = checkMarket(mkt({ optKeys: src }))
        src.push('y')
        assert.deepStrictEqual(m1.optKeys, ['market', 'x'])
        let ag = ['a']
        Object.defineProperty(ag, 1, {
            enumerable: true,
            get: () => {
                throw new Error('boom')
            },
        })
        let bads = [null, 'market', {}, [''], [5], ['a', null], new Set(['a']), ag, revoked()]
        for (let k = 0; k < bads.length; k++) {
            assert.throws(() => checkMarket(mkt({ optKeys: bads[k] })), (err) => err.message === MSG_KEYS, `case ${k}`)
        }
        //normalizeSymbol
        for (let normalizeSymbol of [undefined, null, 'f', {}, 5]) {
            assert.throws(() => checkMarket(mkt({ normalizeSymbol })), (err) => err.message === 'invalid market.normalizeSymbol: must be a function')
        }
    })

    it('Y5 normalizeSymbol之回傳另驗: 須為原始字串, 合通用之代號規則且已大寫(冪等); 不合即拋', function() {
        //W21: 市場描述之錯不靜默送出或寫成檔名
        for (let ret of ['aapl', 'BRK.b', 'A B', '../X', 'X/Y', '', 'X'.repeat(25), Object('AAPL'), 5, null, undefined, ['AAPL'], { toString: () => 'AAPL' }]) {
            let m = checkMarket(mkt({ normalizeSymbol: () => ret }))
            assert.throws(() => normalizeCode(m, 'AAPL', view0()), (err) => err.message === MSG_RET, String(ret))
            let d = createDwdata(mkt({ normalizeSymbol: () => ret }))
            assert.throws(() => d.getCode('AAPL'), (err) => err.message === MSG_RET)
        }
        let m = checkMarket(mkt({ normalizeSymbol: () => 'BRK-B' }))
        assert.strictEqual(normalizeCode(m, 'whatever', view0()), 'BRK-B')
    })

    it('Y6 normalizeSymbol之呼叫: 不帶接收者、同步、收到(symbol, view); 拋Error者原樣拋出, 拋非Error之值改拋固定訊息', function() {
        let seen = []
        let m = checkMarket(mkt({
            normalizeSymbol: function(s, view) {
                seen.push([this, s, Object.keys(view).sort()])
                return 'AAPL'
            },
        }))
        assert.strictEqual(normalizeCode(m, 'q', view0()), 'AAPL')
        assert.deepStrictEqual(seen, [[undefined, 'q', ['rd', 'strict']]])
        let e = new RangeError('invalid symbol: must be a test thing')
        let mE = checkMarket(mkt({
            normalizeSymbol: () => {
                throw e
            },
        }))
        assert.throws(() => normalizeCode(mE, 'q', view0()), (err) => err === e)
        for (let v of ['SECRET', 5, null, undefined, { message: 'x' }]) {
            let mV = checkMarket(mkt({
                normalizeSymbol: () => {
                    throw v
                },
            }))
            assert.throws(() => normalizeCode(mV, 'q', view0()), (err) => err instanceof Error && err.message === 'invalid symbol: must be a valid symbol', String(v))
        }
        //回傳Promise(非同步)者: 回傳非字串 ⇒ 另驗即拒
        let mP = checkMarket(mkt({ normalizeSymbol: async () => 'AAPL' }))
        assert.throws(() => normalizeCode(mP, 'q', view0()), (err) => err.message === MSG_RET)
    })

    it('Y7 市場專屬之鍵: 經view讀同一份快照(各讀一次); 讀optKeys以外之鍵即拋; 與核心之鍵同讀一次', function() {
        //W21、W15
        let n = 0
        let opt = { board: 'TB' }
        Object.defineProperty(opt, 'endpoint', {
            enumerable: true,
            get: () => {
                n++
                return undefined
            },
        })
        let d = createDwdata(fx.market)
        assert.strictEqual(d.getCode('1234', opt), '1234.TB')
        assert.strictEqual(n, 0) //getCode不讀核心之鍵
        //讀optKeys以外之鍵
        let bad = createDwdata(mkt({
            normalizeSymbol: (s, view) => {
                view.strict('market', null, () => true, 'x')
                return 'AAPL'
            },
        }))
        assert.throws(() => bad.getCode('AAPL'), (err) => err.message === 'invalid market.optKeys: must include every key read by normalizeSymbol')
        //市場專屬之嚴格鍵: 讀取拋錯即拒
        let g = {}
        Object.defineProperty(g, 'board', {
            get: () => {
                throw new Error('boom')
            },
        })
        assert.throws(() => d.getCode('1234', g), (err) => err.message === 'invalid opt.board: must be one of \'TA\', \'TB\'')
        assert.throws(() => d.getCode('1234.TA', { board: 'TB' }), (err) => err.message === 'invalid opt.board: must be the same as the suffix of symbol')
        assert.throws(() => d.getCode('1234', 5), (err) => err.message === 'invalid opt: must be a readable object')
    })

    it('Y8 隨機對拍: 通用規則之判定與一個獨立寫成之逐字判定相同(含邊界長度、段數、各分隔字元)', function() {
        //鑑別力: 以獨立之判定(不用同一正規式)對拍
        let CH = 'Aa0&.-=^ _/é'
        let seg = (s) => s.length > 0 && [...s].every((c) => /[A-Za-z0-9&]/.test(c))
        let ref = (s) => {
            if (s.length < 1 || s.length > 24) {
                return null
            }
            let t = s.startsWith('^') ? s.slice(1) : s
            let parts = t.split(/[.\-=]/)
            if (parts.length > 4 || !parts.every(seg)) {
                return null
            }
            return s.toUpperCase()
        }
        let seed = 12345
        let rnd = () => {
            seed = (seed * 1103515245 + 12345) % 2147483648
            return seed / 2147483648
        }
        let diff = 0
        let nOk = 0
        for (let k = 0; k < 20000; k++) {
            let len = Math.floor(rnd() * 27)
            let s = ''
            for (let j = 0; j < len; j++) {
                s += CH[Math.floor(rnd() * CH.length)]
            }
            let a = toYahooSymbol(s)
            if (a !== ref(s)) {
                diff++
            }
            if (a !== null) {
                nOk++
            }
        }
        assert.strictEqual(diff, 0)
        assert.ok(nOk > 100, String(nOk)) //前提: 合格者夠多
    })

    it('Y9 normalizeSymbol誤回傳被拒之Promise: 四入口皆只得回傳不合之錯誤, 不另產生未處理之拒絕(含他realm之Promise); 回傳之物件讀取拋錯者亦得同一錯誤', async function() {
        //W21: 使用端回呼誤寫成async時, 其拒絕標記為已處理(同onTrace、funLog)
        let opt = { endpoint: 'http://127.0.0.1:9/', retryTimes: 0, timeInterval: 0, fdData: './test/_tmp/unit-yahooSymbol' } //本機且為fetch禁用之埠: 未拒絕時亦不連外
        let seen = []
        let olds = process.listeners('unhandledRejection')
        process.removeAllListeners('unhandledRejection')
        process.on('unhandledRejection', (err) => seen.push(err.message))
        let settle = async () => {
            for (let k = 0; k < 3; k++) {
                await new Promise((resolve) => setImmediate(resolve))
            }
        }
        try {
            let foreign = vm.runInNewContext('() => Promise.reject(new Error("boom-foreign"))')
            for (let normalizeSymbol of [async () => {
                throw new Error('boom-async')
            }, foreign]) {
                let d = createDwdata(mkt({ normalizeSymbol }))
                assert.throws(() => d.getCode('AAPL', opt), (err) => err.message === MSG_RET)
                assert.throws(() => d.syncData('y9', 'AAPL', opt), (err) => err.message === MSG_RET)
                await assert.rejects(d.downloadData('AAPL', '2020-01-02', '2020-01-03', opt), (err) => err.message === MSG_RET)
                await assert.rejects(d.saveData('y9', 'AAPL', opt), (err) => err.message === MSG_RET)
            }
            await settle()
            assert.deepStrictEqual(seen, [])
            //對照: 未標記之拒絕確會被收集到
            Promise.reject(new Error('control'))
            await settle()
            assert.deepStrictEqual(seen, ['control'])
        }
        finally {
            process.removeAllListeners('unhandledRejection')
            for (let f of olds) {
                process.on('unhandledRejection', f)
            }
        }
        //回傳之物件於讀取catch時拋錯
        let g = {}
        Object.defineProperty(g, 'catch', {
            get: () => {
                throw new Error('boom')
            },
        })
        for (let ret of [g, revoked()]) {
            assert.throws(() => createDwdata(mkt({ normalizeSymbol: () => ret })).getCode('AAPL'), (err) => err.message === MSG_RET)
        }
    })

    it('Y10 normalizeSymbol所拋之值: 他realm之Error與各種Error皆原樣拋出(含具字串message與name之類別實例, 同wsemi之isErr); 非Error者(含判定即拋錯者)改拋固定訊息', function() {
        //W21; 市場描述可為他realm之物件(Y3), 其拋出之Error亦原樣拋出
        let throwing = (v) => createDwdata(mkt({
            normalizeSymbol: () => {
                throw v
            },
        }))
        class SubErr extends RangeError {}
        let errs = [
            vm.runInNewContext('new Error("invalid symbol: from another realm")'),
            vm.runInNewContext('class E extends TypeError {}; new E("invalid symbol: sub")'),
            new SubErr('invalid symbol: x'),
            new DOMException('invalid symbol: dom', 'DataError'),
        ]
        assert.strictEqual(errs[0] instanceof Error, false) //前提: 確為他realm者
        for (let [k, e] of errs.entries()) {
            assert.throws(() => throwing(e).getCode('AAPL'), (err) => err === e, `case ${k}`)
        }
        //整個市場描述皆來自他realm
        let realm = vm.runInNewContext('({ pkg: "w-realm", normalizeSymbol: () => { throw new Error("invalid symbol: realm market") } })')
        assert.throws(() => createDwdata(realm).getCode('AAPL'), (err) => err.message === 'invalid symbol: realm market')
        //自訂之錯誤類別(未繼承Error而具字串message與name): 視同Error
        class Like {

            constructor() {
                this.name = 'Like'
                this.message = 'invalid symbol: like'
            }

        }
        let like = new Like()
        assert.throws(() => throwing(like).getCode('AAPL'), (err) => err === like)
        //非Error者
        let tagThrows = {}
        Object.defineProperty(tagThrows, Symbol.toStringTag, {
            get: () => {
                throw new Error('SECRET')
            },
        })
        for (let [k, v] of [revoked(), tagThrows, vm.runInNewContext('({ message: "SECRET" })')].entries()) {
            assert.throws(() => throwing(v).getCode('AAPL'), (err) => err instanceof Error && err.message === 'invalid symbol: must be a valid symbol', `case ${k}`)
        }
    })

    it('Y11 normalizeSymbol所拋之值: 判定不受Symbol.toStringTag左右; 標籤為Error之一般物件改拋固定訊息, 他realm之Error子類另定標籤者原樣拋出; 四入口一致', async function() {
        //W21
        let opt = { endpoint: 'http://127.0.0.1:9/', retryTimes: 0, timeInterval: 0, fdData: './test/_tmp/unit-yahooSymbol' } //本機且為fetch禁用之埠: 未拒絕時亦不連外
        let marketOf = (v) => createDwdata(mkt({
            normalizeSymbol: () => {
                throw v
            },
        }))
        let callAll = async (d) => {
            let errs = []
            for (let fn of [
                () => d.getCode('AAPL', opt),
                () => d.downloadData('AAPL', '2020-01-01', '2020-01-02', opt),
                () => d.saveData('y11', 'AAPL', opt),
                () => d.syncData('y11', 'AAPL', opt),
            ]) {
                try {
                    await fn()
                }
                catch (err) {
                    errs.push(err)
                }
            }
            return errs
        }
        //標籤為'Error'之一般物件(無論有無message)
        for (let v of [{ [Symbol.toStringTag]: 'Error' }, { [Symbol.toStringTag]: 'Error', message: 'SECRET', name: 'Error' }]) {
            let errs = await callAll(marketOf(v))
            assert.strictEqual(errs.length, 4)
            for (let err of errs) {
                assert.ok(err !== v && err instanceof Error)
                assert.strictEqual(err.message, 'invalid symbol: must be a valid symbol')
            }
        }
        //他realm之Error子類另定標籤(資料屬性或存取器)
        for (let code of [
            'class E extends Error { constructor(m) { super(m); this[Symbol.toStringTag] = "Custom" } }; new E("invalid symbol: tagged")',
            'class E extends Error { get [Symbol.toStringTag]() { return "Custom" } }; new E("invalid symbol: tagged")',
        ]) {
            let e = vm.runInNewContext(code)
            assert.strictEqual(e instanceof Error, false) //前提: 確為他realm者
            let errs = await callAll(marketOf(e))
            assert.strictEqual(errs.length, 4)
            assert.ok(errs.every((err) => err === e))
        }
    })

})
