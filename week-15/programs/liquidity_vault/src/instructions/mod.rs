// У каждой инструкции функция называется handler — вызываем их по модулю (deposit::handler),
// а glob-реэкспорт нужен Anchor ради структур аккаунтов.
#![allow(ambiguous_glob_reexports)]

pub mod deposit;
pub mod initialize;
pub mod open_position;
pub mod position;
pub mod settle;
pub mod swap;
pub mod withdraw;

pub use deposit::*;
pub use initialize::*;
pub use open_position::*;
pub use position::*;
pub use settle::*;
pub use swap::*;
pub use withdraw::*;
