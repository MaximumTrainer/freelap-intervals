-- The timezone of the browser the athlete last signed in from. intervals.icu keeps one too, but only
-- shows it to a token with SETTINGS:READ, which this app does not ask for. Null until a browser says.

alter table users add column timezone text;
