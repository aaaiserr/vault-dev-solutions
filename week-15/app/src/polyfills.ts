// web3.js и Anchor написаны под Node и ждут глобальный Buffer — в браузере его нет
import { Buffer } from "buffer";

(globalThis as any).Buffer ??= Buffer;
