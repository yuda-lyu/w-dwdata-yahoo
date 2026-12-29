import assert from 'assert'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import { checkName, readFdData, fileNameOf } from '../src/checkPaths.mjs'
import { toYahooSymbol } from '../src/yahooSymbol.mjs'


//規格: sgud/rule/rulebook.md 之 W12(name)、W9與K3例外〈寫入目標之路徑opt〉(fdData)、W20(檔名對應); 判定與訊息取wsemi之chkPath(分層訊息)

let MSG_NAME_STR = 'invalid name: must be a non-empty string'
let MSG_NAME_NUL = 'invalid name: must not contain a NUL character'
let MSG_NAME_SEG = 'invalid name: must be a single file or folder name (no path separators, not \'.\' or \'..\', no control characters or <>:"|?*, no trailing dot or space, not a Windows reserved device name)'
let MSG_FD_STR = 'invalid opt.fdData: must be a non-empty string'
let MSG_FD_NUL = 'invalid opt.fdData: must not contain a NUL character'


describe('unit-checkPaths', function() {

    it('C1 name(一段之名稱): 非空字串、不含NUL與路徑分隔字元、不為.與..、Windows之嚴格規則; 無效即拋wsemi之分層訊息(不帶輸入值)', function() {
        let goods = ['sp100', 'a.b', 'A_b-1', 'com10', 'console', '.hidden', 'a..b', 'a b', '台股50', 'x'.repeat(64), 'CONX', 'nul1']
        let bads = [
            ['', MSG_NAME_STR], [null, MSG_NAME_STR], [undefined, MSG_NAME_STR], [5, MSG_NAME_STR], [{}, MSG_NAME_STR], [[], MSG_NAME_STR], [['a'], MSG_NAME_STR], [true, MSG_NAME_STR],
            ['a\u0000b', MSG_NAME_NUL], ['\u0000', MSG_NAME_NUL],
        ]
        for (let n of ['.', '..', '../x', 'a/b', 'a\\b', 'a.', 'a ', 'CON', 'con.txt', 'nul', 'Aux', 'com1', 'COM0', 'lpt9.x', 'conin$', 'CON .x', 'a:b', 'D:', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'a\nb', 'a\u001fb', 'SECRET/x']) {
            bads.push([n, MSG_NAME_SEG])
        }
        for (let n of goods) {
            checkName(n)
        }
        for (let [n, msg] of bads) {
            assert.throws(() => checkName(n), (err) => err.message === msg, JSON.stringify(n))
        }
    })

    it('C3 readFdData(入口之讀取函數之嚴格鍵): 未給為./data; 可含分隔字元與..; 給了而無效或讀取拋錯即拋wsemi之分層訊息, 不改用預設', function() {
        let rf = (opt) => readFdData(getOptReader('test', opt))
        assert.strictEqual(rf({}), './data')
        assert.strictEqual(rf(undefined), './data')
        assert.strictEqual(rf({ fdData: null }), './data')
        for (let v of ['./x', 'D:/x/y', '../up', '/abs', 'a b', '台股', 'console', '.hidden']) {
            assert.strictEqual(rf({ fdData: v }), v)
        }
        let g = {}
        Object.defineProperty(g, 'fdData', {
            get: () => {
                throw new Error('boom')
            },
        })
        let bads = [
            [{ fdData: '' }, MSG_FD_STR], [{ fdData: 5 }, MSG_FD_STR], [{ fdData: false }, MSG_FD_STR], [{ fdData: {} }, MSG_FD_STR], [{ fdData: ['./x'] }, MSG_FD_STR], [g, MSG_FD_STR],
            [{ fdData: 'a\u0000b' }, MSG_FD_NUL], [{ fdData: '\u0000' }, MSG_FD_NUL],
            [5, 'invalid opt: must be a readable object'], [[], 'invalid opt: must be a readable object'],
        ]
        for (let [opt, msg] of bads) {
            assert.throws(() => rf(opt), (err) => err.message === msg, msg)
        }
    })

    it('C6 name與fdData不收純空白(半形、全形、不換行空白、U+FEFF); fdData之任一段為純空白者亦不收; 首尾或中間帶空白之名稱照收', function() {
        //W12: 純空白經path.resolve會成為名稱為空白之資料夾
        let rf = (v) => readFdData(getOptReader('test', { fdData: v }))
        for (let v of [' ', '   ', '\t', String.fromCharCode(0x3000), String.fromCharCode(0xa0), String.fromCharCode(0xfeff)]) {
            assert.throws(() => checkName(v), (err) => err.message === 'invalid name: must be a non-blank string', JSON.stringify(v))
            assert.throws(() => rf(v), (err) => err.message === 'invalid opt.fdData: must be a non-blank string', JSON.stringify(v))
        }
        for (let v of ['./  ', 'a/ /b', 'C:  ', `./${String.fromCharCode(0x3000)}/x`]) {
            assert.throws(() => rf(v), (err) => err.message === 'invalid opt.fdData: must not contain a blank path segment', JSON.stringify(v))
        }
        for (let v of [' a', 'a b', `a${String.fromCharCode(0x3000)}b`]) {
            checkName(v)
            assert.strictEqual(rf(v), v)
        }
        for (let v of ['./a b/c', 'a//b', './']) {
            assert.strictEqual(rf(v), v)
        }
    })

    it('C7 fdData之任一段為不含副檔名之Windows保留裝置名, 或尾端為點或半形空白: 於Windows拒收(寫檔必失敗), 其他平台照收', function() {
        //W12; .與..為相對路徑之段, 不在此限
        let rf = (v) => readFdData(getOptReader('test', { fdData: v }))
        let msg = 'invalid opt.fdData: must not contain a name that is reserved on Windows or ends with a dot or space'
        for (let v of ['con', './NUL', 'a/com1/b', 'D:/x/aux', './a.', 'a /b', './a./b']) {
            if (process.platform === 'win32') {
                assert.throws(() => rf(v), (err) => err.message === msg, JSON.stringify(v))
            }
            else {
                assert.strictEqual(rf(v), v)
            }
        }
        for (let v of ['.', '..', './', '../..', './a.b/c', 'com10', 'a/conx', 'nul.d']) {
            assert.strictEqual(rf(v), v)
        }
    })

    it('C4 檔名: 第一段為保留裝置名者加前綴_(含大小寫與加副檔名者), 其餘為<代號>.json', function() {
        let cases = [
            ['CON', '_CON.json'], ['CON.DE', '_CON.DE.json'], ['PRN', '_PRN.json'], ['AUX', '_AUX.json'], ['NUL', '_NUL.json'], ['COM1', '_COM1.json'], ['COM9', '_COM9.json'], ['COM0', '_COM0.json'], ['LPT1', '_LPT1.json'], ['LPT0.X', '_LPT0.X.json'],
            ['CONX', 'CONX.json'], ['COM10', 'COM10.json'], ['XCON', 'XCON.json'], ['CON-B', 'CON-B.json'], ['AAPL', 'AAPL.json'], ['^GSPC', '^GSPC.json'], ['2330.TW', '2330.TW.json'], ['EURUSD=X', 'EURUSD=X.json'], ['M&M.NS', 'M&M.NS.json'],
        ]
        for (let [c, f] of cases) {
            assert.strictEqual(fileNameOf(c), f, c)
        }
    })

    it('C5 檔名之窮舉(防禦分支之等價): 通用代號規則之字元集內, 長度1~4之全部代號之檔名皆合chkPath之一段之規則(加前綴後必合)', function() {
        //fileNameOf之第二次驗證不會失敗: 窮舉證據(字元集A、C、O、N、U、L、P、R、X、1、9、^、&、.、-、=)
        let CH = ['A', 'C', 'O', 'N', 'U', 'L', 'P', 'R', 'X', '1', '9', '^', '&', '.', '-', '=']
        let n = 0
        let pre = 0
        let walk = (s) => {
            if (s.length > 0) {
                let c = toYahooSymbol(s)
                if (c !== null) {
                    n++
                    let f = fileNameOf(c)
                    assert.strictEqual(chkPath(f, 'f', { segment: true }), '', f)
                    if (f.startsWith('_')) {
                        pre++
                    }
                }
            }
            if (s.length < 4) {
                for (let ch of CH) {
                    walk(s + ch)
                }
            }
        }
        walk('')
        assert.ok(n > 10000, String(n))
        assert.ok(pre > 0, String(pre))
    })

})
