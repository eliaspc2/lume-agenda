# Size Comparison

Snapshot after creating the standalone `lume-agenda` rewrite and adding the first EFA/CET calendar layer.

## Method A: working tree without `.git` and `node_modules`

Command:

```bash
du -sb --exclude=.git --exclude=node_modules /home/eliaspc/Documentos/Git/lume-hub /home/eliaspc/Documentos/Git/lume-agenda
```

Result:

- LumeHub: `321159709` bytes
- Lume Agenda: `738351` bytes
- Lume Agenda is `0.230%` of LumeHub
- Reduction: `99.770%`

This includes the copied WhatsApp auth files in `lume-agenda/data/runtime/whatsapp-auth`, because they exist on disk now, but excludes `node_modules`.

## Method B: clean app/source comparison

Command:

```bash
du -sb --exclude=.git --exclude=node_modules --exclude='*/node_modules' --exclude='*/dist' --exclude=runtime --exclude=legacy_healthy_code --exclude=data/runtime/whatsapp-auth /home/eliaspc/Documentos/Git/lume-hub /home/eliaspc/Documentos/Git/lume-agenda
```

Result:

- LumeHub: `3165003` bytes
- Lume Agenda: `102313` bytes
- Lume Agenda is `3.233%` of LumeHub
- Reduction: `96.767%`

This is the better comparison for source/design size, because it excludes generated builds, runtime artifacts, legacy reference folders and WhatsApp auth state.
