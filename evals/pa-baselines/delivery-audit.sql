WITH delivered AS (
  SELECT c.botId, r.source, r.sourceId
  FROM delivery_receipts r JOIN chats c ON c.id = r.chatId
  WHERE r.createdAt >= unixepoch(:start) * 1000 AND r.createdAt < unixepoch(:end) * 1000
    AND r.result = 'delivered'
)
SELECT b.name,
  count(*) FILTER (WHERE d.source = 'schedule') AS schedules,
  count(*) FILTER (WHERE d.source = 'wake') AS wakes,
  count(*) FILTER (WHERE d.source = 'helper') AS helpers,
  count(*) FILTER (WHERE d.source = 'delegate') AS delegates,
  count(*) FILTER (WHERE w.reply LIKE '%mail_search%') AS mail_tool_mentions,
  count(DISTINCT w.reply) FILTER (WHERE w.reply LIKE '%mail_search%') AS different_wordings
FROM bots b
LEFT JOIN delivered d ON d.botId = b.id
LEFT JOIN wake_runs w ON d.source = 'wake' AND w.id = d.sourceId
GROUP BY b.id ORDER BY b.name;
