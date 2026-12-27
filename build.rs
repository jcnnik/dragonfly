fn main() {
    println!("cargo:rerun-if-changed=assets/icon.ico");
    winresource::WindowsResource::new()
        .set_icon("assets/icon.ico")
        .set("ProductName", "Dragonfly")
        .set("FileDescription", "Dragonfly")
        .compile()
        .expect("failed to embed the icon");
}
