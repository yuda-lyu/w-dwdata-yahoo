import assert from 'assert'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import { READ_FAILED, checkOpt, snapOpt, rdStrict, rdInt, snapReader, makeView } from '../src/opts.mjs'
import { getFetchOpts } from '../src/requestChart.mjs'


//規格: sgud/rule/rulebook.md 之 W9(選項之檢測: 執行參數無效改用預設, 決定資料口徑者無效即拋, 整數類接受數字字串, 訊息不帶輸入值)、W15(opt本身與快照: 每入口一次、各鍵讀一次、讀取拋錯即無效)

let mk = (opt) => getOptReader('test', opt)

//revoked, 已撤銷之Proxy(讀取即拋錯)
let revoked = () => {
    let p = Proxy.revocable({}, {})
    p.revoke()
    return p.proxy
}

//getterThrows, 某鍵之存取器拋錯
let getterThrows = (k) => {
    let o = {}
    Object.defineProperty(o, k, {
        enumerable: true,
        get: () => {
            throw new Error('boom SECRET')
        },
    })
    return o
}

let DEF_FO = { retryTimes: 3, timeRetry: 1000, timeRetryMax: 60000, timeRequest: 30000, timeInterval: 700 }


describe('unit-opts', function() {

    it('O1 rdInt: 未給(undefined、null)用預設; 有效之數字與數字字串轉為數值(cint); -0以0計', function() {
        let spec = { use: 'count' }
        assert.strictEqual(rdInt(mk({}), 'k', 7, spec, 'x'), 7)
        assert.strictEqual(rdInt(mk({ k: undefined }), 'k', 7, spec, 'x'), 7)
        assert.strictEqual(rdInt(mk({ k: null }), 'k', 7, spec, 'x'), 7)
        assert.strictEqual(rdInt(mk({ k: 3 }), 'k', 7, spec, 'x'), 3)
        assert.strictEqual(rdInt(mk({ k: '3' }), 'k', 7, spec, 'x'), 3)
        assert.strictEqual(rdInt(mk({ k: ' 50 ' }), 'k', 7, spec, 'x'), 50)
        assert.strictEqual(rdInt(mk({ k: '1e3' }), 'k', 7, spec, 'x'), 1000)
        assert.strictEqual(rdInt(mk({ k: '007' }), 'k', 7, spec, 'x'), 7)
        assert.strictEqual(rdInt(mk({ k: '3.0' }), 'k', 7, spec, 'x'), 3)
        assert.strictEqual(typeof rdInt(mk({ k: '3' }), 'k', 7, spec, 'x'), 'number')
        assert.strictEqual(Object.is(rdInt(mk({ k: -0 }), 'k', 7, spec, 'x'), 0), true)
        assert.strictEqual(Object.is(rdInt(mk({ k: '-0' }), 'k', 7, spec, 'x'), 0), true)
        assert.strictEqual(rdInt(mk({ k: 0 }), 'k', 7, spec, 'x'), 0) //0為有效值, 不被當成未給
        assert.strictEqual(rdInt(mk({ k: '2147483647' }), 'k', 7, { use: 'timer' }, 'x'), 2147483647)
    })

    it('O2 rdInt: 給了而無效改用預設(不拋): 非整數、Infinity、NaN、0x10、負數、布林、物件、超出範圍', function() {
        let spec = { use: 'timer', min: 1 }
        for (let v of [1.5, Infinity, -Infinity, NaN, '0x10', '1.5', 'x', '', ' ', -1, true, false, {}, [], [3], () => 3, 10n, 0, 2147483648, '2147483648', READ_FAILED]) {
            assert.strictEqual(rdInt(mk({ k: v }), 'k', 7, spec, 'x'), 7, String(typeof v))
        }
        //範圍之界線
        assert.strictEqual(rdInt(mk({ k: 1 }), 'k', 7, spec, 'x'), 1)
        assert.strictEqual(rdInt(mk({ k: 2147483647 }), 'k', 7, spec, 'x'), 2147483647)
        assert.strictEqual(rdInt(mk({ k: 0 }), 'k', 7, { use: 'timer' }, 'x'), 0)
        assert.strictEqual(rdInt(mk({ k: 4294967295 }), 'k', 7, { use: 'count' }, 'x'), 4294967295)
        assert.strictEqual(rdInt(mk({ k: 4294967296 }), 'k', 7, { use: 'count' }, 'x'), 7)
    })

    it('O3 opt本身: undefined與null視為未給; 非一般物件或不可讀即拋固定訊息(四入口共用之判定)', function() {
        //主控裁示乙: 拒絕不可讀或非一般物件之opt(原型: 視為未給)
        assert.strictEqual(checkOpt(undefined), null)
        assert.strictEqual(checkOpt(null), null)
        let o = {}
        assert.strictEqual(checkOpt(o), o)
        let n = Object.create(null)
        assert.strictEqual(checkOpt(n), n)
        let px = new Proxy({}, {})
        assert.strictEqual(checkOpt(px), px) //可讀之Proxy(一般物件)可用
        let getProtoThrows = new Proxy({}, {
            getPrototypeOf: () => {
                throw new Error('boom')
            },
        })
        class K {}
        for (let v of [5, 0, '', 'x', true, false, [], [1], () => {}, new Date(), new K(), new Map(), Object.create({}), revoked(), getProtoThrows, 1n, Symbol('s')]) {
            assert.throws(() => checkOpt(v), (err) => err.message === 'invalid opt: must be a readable object', typeof v)
            assert.throws(() => snapOpt(v, ['k']), (err) => err.message === 'invalid opt: must be a readable object', typeof v)
        }
    })

    it('O4 rdStrict(讀快照): 未給用預設; 有效原樣回傳; 給了而無效或讀取拋錯即拋, 訊息固定且不帶輸入值', function() {
        let sn = (opt) => snapOpt(opt, ['useEvents', 'k'])
        assert.strictEqual(rdStrict(sn({}), 'useEvents', false, isbol, 'a boolean'), false)
        assert.strictEqual(rdStrict(sn(undefined), 'useEvents', false, isbol, 'a boolean'), false)
        assert.strictEqual(rdStrict(sn({ useEvents: null }), 'useEvents', false, isbol, 'a boolean'), false)
        assert.strictEqual(rdStrict(sn({ useEvents: true }), 'useEvents', false, isbol, 'a boolean'), true)
        assert.strictEqual(rdStrict(sn({ useEvents: false }), 'useEvents', true, isbol, 'a boolean'), false) //false為有效值
        for (let v of ['SECRET-VALUE-xyz', 1, 0, 'true', {}, [], READ_FAILED]) {
            assert.throws(() => rdStrict(sn({ useEvents: v }), 'useEvents', false, isbol, 'a boolean'), (err) => {
                assert.strictEqual(err.message, 'invalid opt.useEvents: must be a boolean')
                return true
            })
        }
        //讀取拋錯(存取器)即拋(V11; 原型: 視為未給)
        assert.throws(() => rdStrict(sn(getterThrows('useEvents')), 'useEvents', false, isbol, 'a boolean'), (err) => err.message === 'invalid opt.useEvents: must be a boolean')
        //檢測函數拋錯亦視為無效(即拋固定訊息)
        assert.throws(() => rdStrict(sn({ k: 1 }), 'k', 0, () => {
            throw new Error('boom SECRET')
        }, 'ok'), (err) => err.message === 'invalid opt.k: must be ok')
        //檢測函數須回傳恰為true
        assert.throws(() => rdStrict(sn({ k: 1 }), 'k', 0, () => 'yes', 'ok'), /invalid opt\.k/)
    })

    it('O5 getFetchOpts: 預設值、數字字串轉數值、無效改用預設(逐鍵); timeRequest之範圍1~300000; opt不可讀即拋', function() {
        assert.deepStrictEqual(getFetchOpts({}), DEF_FO)
        assert.deepStrictEqual(getFetchOpts(), DEF_FO)
        assert.deepStrictEqual(getFetchOpts(null), DEF_FO)
        assert.deepStrictEqual(getFetchOpts({ retryTimes: '5', timeRetry: ' 10 ', timeRetryMax: 20, timeRequest: '40', timeInterval: '0' }), { retryTimes: 5, timeRetry: 10, timeRetryMax: 20, timeRequest: 40, timeInterval: 0 })
        assert.deepStrictEqual(getFetchOpts({ retryTimes: 0 }).retryTimes, 0)
        //無效逐鍵改用預設, 不影響其他鍵
        let bad = getFetchOpts({ retryTimes: -1, timeRetry: 1.5, timeRetryMax: '0x10', timeRequest: 0, timeInterval: Infinity })
        assert.deepStrictEqual(bad, DEF_FO)
        assert.deepStrictEqual(getFetchOpts({ retryTimes: 2, timeRequest: -5 }), { ...DEF_FO, retryTimes: 2 })
        //timeRequest之上限300000(同Node內建fetch之標頭與本體之預設逾時)
        assert.strictEqual(getFetchOpts({ timeRequest: 300000 }).timeRequest, 300000)
        assert.strictEqual(getFetchOpts({ timeRequest: 1 }).timeRequest, 1)
        assert.strictEqual(getFetchOpts({ timeRequest: 300001 }).timeRequest, 30000)
        assert.strictEqual(getFetchOpts({ timeRequest: 2147483647 }).timeRequest, 30000)
        //讀取拋錯之鍵改用預設(執行參數), 其他鍵不受影響
        let g = getterThrows('timeRetry')
        g.retryTimes = 1
        assert.deepStrictEqual(getFetchOpts(g), { ...DEF_FO, retryTimes: 1 })
        //opt不可讀即拋
        assert.throws(() => getFetchOpts(revoked()), /^Error: invalid opt: must be a readable object$/)
    })

    it('O6 快照: 各鍵只讀一次、只讀自有屬性(不讀繼承鍵)、凍結、不改寫opt; 讀取拋錯記為READ_FAILED', function() {
        //V11、V9
        let n = 0
        let opt = {}
        Object.defineProperty(opt, 'a', {
            enumerable: true,
            get: () => {
                n++
                return n
            },
        })
        let s = snapOpt(opt, ['a', 'b', 'a'])
        assert.strictEqual(n, 1) //重複之鍵亦只讀一次
        assert.strictEqual(s.a, 1)
        assert.strictEqual(s.a, 1)
        assert.strictEqual(s.b, undefined)
        assert.ok(Object.isFrozen(s))
        assert.strictEqual(Object.getPrototypeOf(s), null)
        assert.deepStrictEqual(Object.keys(opt), ['a'])
        //只讀自有屬性: 經原型鏈繼承之鍵不讀(Object.prototype被加鍵亦然)
        let inh = Object.create(null)
        assert.strictEqual(snapOpt(inh, ['toString']).toString, undefined)
        Object.prototype.endpointForTest = 'http://other.example/' // eslint-disable-line no-extend-native
        try {
            assert.strictEqual(snapOpt({}, ['endpointForTest']).endpointForTest, undefined)
        }
        finally {
            delete Object.prototype.endpointForTest
        }
        //讀取拋錯
        let s2 = snapOpt(getterThrows('a'), ['a'])
        assert.strictEqual(s2.a, READ_FAILED)
        let px = new Proxy({ a: 1 }, {
            get: () => {
                throw new Error('boom')
            },
        })
        assert.strictEqual(snapOpt(px, ['a']).a, READ_FAILED)
        let px2 = new Proxy({ a: 1 }, {
            getOwnPropertyDescriptor: () => {
                throw new Error('boom')
            },
        })
        assert.strictEqual(snapOpt(px2, ['a']).a, READ_FAILED)
        //未給opt時各鍵皆undefined
        assert.deepStrictEqual({ ...snapOpt(undefined, ['a', 'b']) }, { a: undefined, b: undefined })
    })

    it('O7 makeView: 只能讀optKeys所列之鍵; rd為執行參數之讀法(讀取拋錯改用預設), strict為嚴格讀法(讀取拋錯即拋)', function() {
        let opt = getterThrows('x')
        opt.board = 'TB'
        opt.n = '5'
        let snap = snapOpt(opt, ['board', 'x', 'n', 'endpoint', 'debug', 'funLog'])
        let v = makeView('t view', snap, ['board', 'x', 'n'])
        assert.ok(Object.isFrozen(v))
        assert.strictEqual(v.strict('board', null, (s) => s === 'TA' || s === 'TB', 'x'), 'TB')
        assert.throws(() => v.strict('x', null, () => true, 'a thing'), (err) => err.message === 'invalid opt.x: must be a thing')
        assert.strictEqual(v.rd('x', 'dflt', () => true, 'a thing', 'dflt'), 'dflt')
        assert.strictEqual(v.rd.read('x'), undefined)
        assert.strictEqual(v.rd.read('board'), 'TB')
        assert.strictEqual(rdInt(v.rd, 'n', 1, { use: 'count' }, 'x'), 5)
        //未宣告之鍵(含快照內有者)
        for (let k of ['endpoint', 'other', 5]) {
            assert.throws(() => v.strict(k, null, () => true, 'x'), (err) => err.message === 'invalid market.optKeys: must include every key read by normalizeSymbol')
            assert.throws(() => v.rd(k, null, () => true, 'x', 'x'), (err) => err.message === 'invalid market.optKeys: must include every key read by normalizeSymbol')
            assert.throws(() => v.rd.read(k), (err) => err.message === 'invalid market.optKeys: must include every key read by normalizeSymbol')
        }
    })

    it('O8 opt.debug: 無效或讀取拋錯之執行參數經funLog警告(固定詞彙, 不含輸入值); debug未給不警告', function() {
        getOptReader.resetWarned()
        let logs = []
        let opt = getterThrows('timeRetry')
        opt.retryTimes = 'SECRET-x'
        opt.debug = true
        opt.funLog = (msg) => logs.push(msg)
        let snap = snapOpt(opt, ['retryTimes', 'timeRetry', 'debug', 'funLog'])
        let rd = snapReader('w-dwdata-yahoo-test o8', snap)
        assert.strictEqual(rdInt(rd, 'retryTimes', 3, { use: 'count' }, 'a non-negative integer'), 3)
        assert.strictEqual(rdInt(rd, 'timeRetry', 1000, { use: 'timer' }, 'a non-negative integer'), 1000)
        assert.deepStrictEqual(logs, [
            '[w-dwdata-yahoo-test o8] invalid opt.retryTimes: must be a non-negative integer, using default 3',
            '[w-dwdata-yahoo-test o8] invalid opt.timeRetry: must be a non-negative integer, using default 1000',
        ])
        assert.ok(logs.every((l) => !l.includes('SECRET')))
        //debug未給: 不警告
        getOptReader.resetWarned()
        let logs2 = []
        let snap2 = snapOpt({ retryTimes: 'x', funLog: (m) => logs2.push(m) }, ['retryTimes', 'debug', 'funLog'])
        assert.strictEqual(rdInt(snapReader('w-dwdata-yahoo-test o8b', snap2), 'retryTimes', 3, { use: 'count' }, 'x'), 3)
        assert.deepStrictEqual(logs2, [])
        getOptReader.resetWarned()
    })

})
