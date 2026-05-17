# LumeHub Migration

Migration executed on `2026-05-17`.

Source:

```text
/home/eliaspc/Documentos/Git/lume-hub/runtime/lxd/host-mounts/data
```

Backup:

```text
/home/eliaspc/Documentos/Git/lume-hub/runtime/lxd/host-mounts/data/runtime/backups/lume-agenda-migration/2026-05-17T16-42-07-975Z
```

Result:

- groups migrated: `4`
- active LumeHub calendar files removed: `8`
- events migrated: `53`
- notifications migrated: `132`

Target calendars:

- `data/courses/EFA/calendar.json`
  - events: `26`
  - notifications: `70`
  - pending: `32`
  - sent/preserved: `38`
- `data/courses/CET/calendar.json`
  - events: `17`
  - notifications: `51`
  - pending: `19`
  - sent/preserved: `32`
- `data/groups/120363407930749323@g.us/calendar.json`
  - events: `10`
  - notifications: `11`
  - pending: `7`
  - sent/preserved: `4`

Status mapping:

- `pending` stayed `pending`
- `waiting_confirmation` became `sent`, because LumeHub had already accepted/sent those notifications to WhatsApp but lacked final confirmation
- failed/cancelled-like statuses are preserved as non-pending states when present

After migration, LumeHub backend and host services were left stopped to avoid duplicate WhatsApp alerts from the old runtime.
