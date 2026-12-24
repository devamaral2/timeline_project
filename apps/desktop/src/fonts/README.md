# Fonts

The three voices of the design system, compiled into the app and used wherever the desktop has no
font of its own to follow (Linux Mint; Omarchy keeps its fonts): Figtree for the interface,
Newsreader for titles, JetBrains Mono for paths, keys and counters.

They are fixed-weight instances of the variable fonts in `apps/web/src/fonts` (Qt before 6.7 does
not pick weights of a bundled variable font), made with fontTools:

```sh
python3 -m fontTools.varLib.instancer Figtree.ttf wght=500 --update-name-table --static -o Figtree-Medium.ttf
python3 -m fontTools.varLib.instancer Newsreader.ttf opsz=24 -o step.ttf   # then wght=400 --static
```

All three are under the SIL Open Font License (the `*-OFL.txt` files here).
