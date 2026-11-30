//連網實測(手動執行, 不在npm test內): 以資料來源之公開介面(非官方, 無服務保證)核對通用之代號規則與Node內建fetch之請求
//用法(於套件根): node test/tools/liveChart.mjs [--only L2]
//只送代號與期間; 全部約5個請求, 依套件之節制(任兩次請求相隔至少700毫秒)
//各請求之結果(kind、httpStatus、attempts)取自onTrace之result與done事件並印出, 供觀察fetch另送之標頭(accept-language、sec-fetch-mode)是否使請求被擋(blocked、rateLimited)
//暫存於 ./test/_tmp/liveChart/(結束時清除); 全部通過離開碼0, 有失敗(含斷網、被擋)離開碼1
import assert from 'assert'
import fs from 'fs'
import path from 'path'
import WDwdataYahoo from '../../src/WDwdataYahoo.mjs'


let fdRoot = path.resolve('./test/_tmp/liveChart')
let { downloadData, saveData, getCode } = WDwdataYahoo()

//obs, 各請求之觀察(由onTrace之事件取得)
let obs = []
let tracer = (label) => {
    return {
        onTrace: (e) => {
            if (e.type === 'result') {
                obs.push(`${label} attempt[${e.n}] kind[${e.kind}] status[${e.httpStatus}]`)
            }
            if (e.type === 'done') {
                obs.push(`${label} done kind[${e.kind}] attempts[${e.attempts}]`)
            }
        },
    }
}

let cases = []
let it = (name, fn) => cases.push({ name, fn })

it('L1 2330.TW(台股) 2020-01: 15個交易日(含農曆春節休市), 首日2020-01-02、末日2020-01-31; 各列之還原一致', async () => {
    let rows = await downloadData('2330.tw', '2020-01-01', '2020-01-31', tracer('L1'))
    assert.ok(Array.isArray(rows), '取不到資料(斷網或被擋, 見觀察之kind)')
    assert.strictEqual(rows.length, 15)
    assert.deepStrictEqual([rows[0].time, rows[14].time], ['2020-01-02T00:00:00', '2020-01-31T00:00:00'])
    for (let r of rows) {
        assert.ok([r.Open, r.High, r.Low, r.Close, r.AdjClose, r.OpenAdj, r.HighAdj, r.LowAdj, r.CloseAdj].every((v) => Number.isFinite(v) && v > 0))
        assert.strictEqual(r.CloseAdj, r.AdjClose)
        assert.ok(Math.abs(r.OpenAdj / r.Open - r.AdjClose / r.Close) < 1e-9)
    }
})

it('L2 AAPL(美股) 2020-01: 21個交易日(元旦與馬丁路德金紀念日休市), 首日2020-01-02、末日2020-01-31', async () => {
    let rows = await downloadData('aapl', '2020-01-01', '2020-01-31', tracer('L2'))
    assert.ok(Array.isArray(rows), '取不到資料(斷網或被擋, 見觀察之kind)')
    assert.strictEqual(rows.length, 21)
    assert.deepStrictEqual([rows[0].time, rows[20].time], ['2020-01-02T00:00:00', '2020-01-31T00:00:00'])
    assert.ok(!rows.some((v) => v.time === '2020-01-20T00:00:00'))
})

it('L3 ^GSPC(指數)與BRK-B(股別以連字號) 2020-01: 各21日; BRK.B照送(通用規則不改寫)而無資料回[]', async () => {
    let g = await downloadData('^gspc', '2020-01-01', '2020-01-31', tracer('L3a'))
    assert.ok(Array.isArray(g), '取不到資料(斷網或被擋, 見觀察之kind)')
    assert.strictEqual(g.length, 21)
    let b = await downloadData('brk-b', '2020-01-01', '2020-01-31', tracer('L3b'))
    assert.strictEqual(b.length, 21)
    assert.strictEqual(getCode('brk.b'), 'BRK.B')
    let n = await downloadData('brk.b', '2020-01-01', '2020-01-31', tracer('L3c'))
    assert.deepStrictEqual(n, [])
})

it('L4 saveData 2330.TW自2020-01-01起: 整檔寫入, 首日2020-01-02, 檔名為2330.TW.json', async () => {
    let res = await saveData('live', '2330.TW', { fdData: fdRoot, dayStart: '2020-01-01', ...tracer('L4') })
    assert.strictEqual(res.status, 'saved', `status[${res.status}] kind[${res.kind}]`)
    assert.strictEqual(res.first, '2020-01-02')
    assert.strictEqual(res.fp, path.join(fdRoot, 'live', '2330.TW.json'))
    let j = JSON.parse(fs.readFileSync(res.fp, 'utf8'))
    assert.deepStrictEqual([j.code, j.currency, j.gmtoffset], ['2330.TW', 'TWD', 28800])
})


let main = async () => {
    let only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null
    let nFail = 0
    fs.rmSync(fdRoot, { recursive: true, force: true })
    try {
        for (let c of cases) {
            if (only !== null && !c.name.startsWith(`${only} `)) {
                continue
            }
            try {
                await c.fn()
                console.log(`ok   ${c.name}`)
            }
            catch (err) {
                nFail++
                console.log(`FAIL ${c.name}`)
                console.log(`     ${err.message}`)
            }
        }
    }
    finally {
        fs.rmSync(fdRoot, { recursive: true, force: true })
    }
    console.log('observations:')
    for (let l of obs) {
        console.log(`  ${l}`)
    }
    process.exitCode = nFail > 0 ? 1 : 0
}
main()
