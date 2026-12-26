//! Stands in for dlltool.exe on a machine that has only Rust's own GNU toolchain: the dlltool shipped
//! with it calls an assembler that is not there. Turns "-d DEF -D DLL -l LIB" into "lld-link /lib".
use std::{env, fs, process::{Command, exit}};
fn main() {
    let a: Vec<String> = env::args().collect();
    let get = |f: &str| a.iter().position(|x| x == f).map(|i| a[i + 1].clone()).unwrap_or_else(|| panic!("{f} is missing"));
    let (def, dll, lib) = (get("-d"), get("-D"), get("-l"));
    let body: String = fs::read_to_string(&def).unwrap().lines().filter(|l| !l.trim_start().starts_with("LIBRARY")).map(|l| format!("{l}\n")).collect();
    let named = format!("{def}.lld.def");
    fs::write(&named, format!("LIBRARY \"{dll}\"\n{body}")).unwrap();
    let s = Command::new(env::var("LLD_LINK").unwrap()).args(["/lib", "/machine:x64", &format!("/def:{named}"), &format!("/out:{lib}")]).status().unwrap();
    exit(s.code().unwrap_or(1));
}
