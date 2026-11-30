//timers, 等待與取得現在之時刻; 為可替換之物件屬性, 供測試注入(記錄等待之毫秒數而不真的等待、指定現在之時刻), 套件內一律經此等待與取時刻
let timers = {
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
}


export default timers
