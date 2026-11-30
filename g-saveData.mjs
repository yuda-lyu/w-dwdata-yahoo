import WDwdataYahoo from './src/WDwdataYahoo.mjs'


async function test() {

    let { saveData } = WDwdataYahoo()

    //AAPL(美股)全史, 存於 ./data/us/AAPL.json
    let r1 = await saveData('us', 'AAPL', {
        useShowLog: true,
    })
    console.log(r1.status, r1.n, r1.first, r1.last)
    // => saved <列數> 1980-12-12 <末日>

    //2330.TW(台股)自2020-01-01起, 存於 ./data/tw/2330.TW.json
    let r2 = await saveData('tw', '2330.TW', {
        dayStart: '2020-01-01',
        useShowLog: true,
    })
    console.log(r2.status, r2.n, r2.first, r2.last)
    // => saved <列數> 2020-01-02 <末日>

}
test()
    .catch((err) => {
        console.log(err)
    })


//node g-saveData.mjs
