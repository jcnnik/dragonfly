<p align="center"><img src="assets/icon.png" width="96" alt="Dragonfly icon"></p>

# Dragonfly

Dragonfly is a small Windows launcher for a build of a game. It starts the build, keeps it up to date and shows all of its settings in one place.

![The home page of Dragonfly](assets/screenshot.png)

## What it does

- **Home:** starts the game and shows whether it is being prepared or running. The most used settings can be changed right there.
- **Settings:** has every option of the build, each with a description and its default. It has search, presets, a list of what you changed, and a reset for one page or everything. Special options stay out of the way until you turn on expert mode.
- **Keys:** changes the key bindings.
- **Mods:** turns mods on and off.
- **Runtimes:** installs the libraries for DLSS, FSR and XeSS, and shows their versions.
- **Achievements:** shows how far you are.
- **Updates:** installs any recent version of the build, older ones too, and shows its release notes.
- **System:** opens the folders and shows the logs.

Dragonfly contains no game files. You need your own copy of the game.

## How to use it

1. Download the program from the [latest release](https://github.com/jcnnik/dragonfly/releases/latest).
2. Put it into the folder of your build and start it. There is nothing to install.
3. It finds the build and the game by itself if they are nearby. Otherwise it asks for the folder once.

[VI Tools](https://github.com/jcnnik/vi-tools) can also install Dragonfly and keep it up to date.

Windows may warn at the first start because the program is not signed: click "More info", then "Run anyway".

## Good to know

- New options of the build show up by themselves, with their names and descriptions. Dragonfly does not need an update for that.
- Only the line of the changed option is replaced in a settings file. Before the first change, a copy ending in `.before-launcher` is put beside the file.
- Downloads are checked against their published SHA-256 checksum or their maker's signature. Without either, nothing is installed. The last three replaced versions of the build are kept.
- Dragonfly looks for its own updates and asks first. It sends no data about you.
- Its own data is in `%LOCALAPPDATA%\dragonfly`.

## Build it yourself

You need Rust and the Visual Studio C++ build tools on Windows.

```sh
cargo test
cargo build --release
```

The program is then in `target/release`.

## License

GPL-3.0-or-later, see [LICENSE](LICENSE). Code and texts from other projects are credited in the source files that contain them. The Mona Sans font is under the SIL Open Font License 1.1, see [ui/OFL.txt](ui/OFL.txt).
