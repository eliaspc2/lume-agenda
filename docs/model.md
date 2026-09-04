# Data Model

Source of truth lives under `data/`.

Groups:

```text
data/courses/courses.json
data/courses/EFA/calendar.json
data/courses/CET-CIBER/calendar.json
data/courses/CET-DADOS/calendar.json
data/groups/groups.json
data/groups/<group-jid>/prompt.md
data/groups/<group-jid>/calendar.json
```

Current primary course calendars:

- `EFA`
- `CET-CIBER`
- `CET-DADOS`

Future CET groups must receive their own course id and calendar, instead of sharing `CET-CIBER`, when their schedules are independent.

Groups can point to one course with `courseId`. Course events are sent to every enabled group assigned to that course unless explicit target groups are added later.

Calendar file:

```json
{
  "schemaVersion": 1,
  "events": [
    {
      "eventId": "event_...",
      "groupJid": "120363xxx@g.us",
      "title": "Aula",
      "startsAt": "2026-05-20T09:00:00+01:00",
      "message": "Lembrete.",
      "status": "active",
      "alerts": [
        {
          "alertId": "alert_...",
          "sendAt": "2026-05-19T09:00:00+01:00",
          "status": "pending",
          "sentAt": null,
          "whatsAppMessageId": null,
          "text": "Lembrete."
        }
      ]
    }
  ]
}
```

Alert statuses:

- `pending`
- `sent`
- `failed`
- `cancelled`
