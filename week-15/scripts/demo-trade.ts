/**
 * «Трейдер» для демо: основной кошелёк меняет 500 TOKEN_A → TOKEN_B и обратно.
 * Открытая позиция vault получает с этого комиссии.   yarn demo:trade
 */
import { connect, readConfig, run, trade } from "./common";

run(async () => {
  await trade(await connect(), readConfig());
  console.log("Готово: трейдер обменял 500 TOKEN_A туда и обратно. На сайте нажмите Collect Fees.");
});
