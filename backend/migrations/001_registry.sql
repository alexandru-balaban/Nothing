PRAGMA user_version=1;
CREATE TABLE buildings(egid INTEGER PRIMARY KEY,district INTEGER,gklas INTEGER,record TEXT NOT NULL);
CREATE INDEX buildings_district_class ON buildings(district,gklas);
CREATE TABLE entrances(egid INTEGER NOT NULL REFERENCES buildings(egid),edid INTEGER NOT NULL,record TEXT NOT NULL,PRIMARY KEY(egid,edid));
CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
