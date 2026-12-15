export const OWNER_KEY_USE =
  "json_extract(meta,'$.via')='owner' AND NOT (json_extract(meta,'$.outcome')='failed' AND COALESCE(amountMicros,0)=0)";
