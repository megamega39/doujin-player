use super::*;
use std::sync::Mutex;

/// テスト終了時に消える一時フォルダ
struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("doujin-player-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn new_db() -> Mutex<Connection> {
    let conn = Connection::open_in_memory().unwrap();
    crate::db::run_migrations(&conn).unwrap();
    conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
    Mutex::new(conn)
}

/// 指定秒数の無音 WAV（8kHz / 8bit / モノラル）
fn write_wav(path: &Path, secs: u32) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let len = 8000 * secs;
    let mut b: Vec<u8> = Vec::new();
    b.extend(b"RIFF");
    b.extend((36 + len).to_le_bytes());
    b.extend(b"WAVEfmt ");
    b.extend(16u32.to_le_bytes());
    b.extend(1u16.to_le_bytes());
    b.extend(1u16.to_le_bytes());
    b.extend(8000u32.to_le_bytes());
    b.extend(8000u32.to_le_bytes());
    b.extend(1u16.to_le_bytes());
    b.extend(8u16.to_le_bytes());
    b.extend(b"data");
    b.extend(len.to_le_bytes());
    b.resize(b.len() + len as usize, 128);
    std::fs::write(path, b).unwrap();
}

fn scan(db: &Mutex<Connection>, root: &Path) {
    scan_library_root_with_progress(db, root, None).unwrap();
}

fn titles(db: &Mutex<Connection>) -> Vec<String> {
    let conn = db.lock().unwrap();
    let mut stmt = conn.prepare("SELECT title FROM tracks ORDER BY track_no").unwrap();
    let rows = stmt.query_map([], |r| r.get(0)).unwrap();
    rows.map(|r| r.unwrap()).collect()
}

fn exec(db: &Mutex<Connection>, sql: &str) {
    db.lock().unwrap().execute_batch(sql).unwrap();
}

fn text(db: &Mutex<Connection>, sql: &str) -> String {
    db.lock().unwrap().query_row(sql, [], |r| r.get(0)).unwrap()
}

fn count(db: &Mutex<Connection>, sql: &str) -> i64 {
    db.lock().unwrap().query_row(sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn rescan_keeps_manual_order_and_appends_new_tracks() {
    let (dir, db) = (TempDir::new(), new_db());
    for n in ["1.wav", "3.wav"] {
        write_wav(&dir.0.join("work").join(n), 1);
    }
    scan(&db, &dir.0);
    exec(&db, "UPDATE tracks SET track_no = CASE title WHEN '1.wav' THEN 2 ELSE 1 END");
    write_wav(&dir.0.join("work/2.wav"), 1);
    scan(&db, &dir.0);
    assert_eq!(titles(&db), ["3.wav", "1.wav", "2.wav"]);
}

#[test]
fn rescan_inserts_new_tracks_naturally_without_manual_order() {
    let (dir, db) = (TempDir::new(), new_db());
    for n in ["1.wav", "3.wav"] {
        write_wav(&dir.0.join("work").join(n), 1);
    }
    scan(&db, &dir.0);
    write_wav(&dir.0.join("work/2.wav"), 1);
    scan(&db, &dir.0);
    assert_eq!(titles(&db), ["1.wav", "2.wav", "3.wav"]);
}

#[test]
fn rescan_removes_deleted_tracks_and_keeps_manual_order() {
    let (dir, db) = (TempDir::new(), new_db());
    for n in ["1.wav", "2.wav", "3.wav"] {
        write_wav(&dir.0.join("work").join(n), 1);
    }
    scan(&db, &dir.0);
    exec(&db, "UPDATE tracks SET track_no = CASE title WHEN '3.wav' THEN 1 WHEN '2.wav' THEN 2 ELSE 3 END");
    std::fs::remove_file(dir.0.join("work/2.wav")).unwrap();
    scan(&db, &dir.0);
    assert_eq!(titles(&db), ["3.wav", "1.wav"]);
}

#[test]
fn rescan_keeps_existing_thumbnail_and_falls_back_when_missing() {
    let (dir, db) = (TempDir::new(), new_db());
    write_wav(&dir.0.join("work/1.wav"), 1);
    std::fs::write(dir.0.join("work/auto.jpg"), b"x").unwrap();
    let custom = dir.0.join("custom.png");
    std::fs::write(&custom, b"x").unwrap();
    scan(&db, &dir.0);
    db.lock()
        .unwrap()
        .execute("UPDATE works SET thumbnail_path = ?1", [custom.to_str().unwrap()])
        .unwrap();

    scan(&db, &dir.0);
    assert!(text(&db, "SELECT thumbnail_path FROM works").ends_with("custom.png"));

    std::fs::remove_file(&custom).unwrap();
    scan(&db, &dir.0);
    assert!(text(&db, "SELECT thumbnail_path FROM works").ends_with("auto.jpg"));
}

#[test]
fn moved_work_keeps_user_data() {
    let (dir, db) = (TempDir::new(), new_db());
    write_wav(&dir.0.join("old/本編/1.wav"), 1);
    write_wav(&dir.0.join("old/本編/2.wav"), 2);
    scan(&db, &dir.0);
    let id = text(&db, "SELECT id FROM works");
    exec(&db, "UPDATE works SET is_favorite = 1; UPDATE tracks SET play_count = 7");

    std::fs::create_dir_all(dir.0.join("sub")).unwrap();
    std::fs::rename(dir.0.join("old"), dir.0.join("new")).unwrap();
    scan(&db, &dir.0);

    assert_eq!(count(&db, "SELECT COUNT(*) FROM works"), 1);
    assert_eq!(text(&db, "SELECT id FROM works WHERE is_favorite = 1"), id);
    assert_eq!(text(&db, "SELECT title FROM works"), "new");
    assert_eq!(count(&db, "SELECT COUNT(*) FROM tracks WHERE play_count = 7"), 2);
    assert!(Path::new(&text(&db, "SELECT file_path FROM tracks LIMIT 1")).is_file());
}

#[test]
fn work_moved_to_another_root_keeps_user_data() {
    let (a, b, db) = (TempDir::new(), TempDir::new(), new_db());
    write_wav(&a.0.join("work/1.wav"), 1);
    scan(&db, &a.0);
    db.lock()
        .unwrap()
        .execute("INSERT INTO library_roots VALUES ('r', ?1, 0)", [a.0.to_str().unwrap()])
        .unwrap();
    exec(&db, "UPDATE works SET is_favorite = 1");
    std::fs::rename(a.0.join("work"), b.0.join("moved")).unwrap();
    scan(&db, &b.0);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM works"), 1);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM works WHERE is_favorite = 1"), 1);
}

#[test]
fn different_content_is_not_adopted() {
    let (dir, db) = (TempDir::new(), new_db());
    write_wav(&dir.0.join("old/1.wav"), 1);
    scan(&db, &dir.0);
    std::fs::remove_dir_all(dir.0.join("old")).unwrap();
    write_wav(&dir.0.join("new/1.wav"), 2);
    scan(&db, &dir.0);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM works"), 2);
}

#[test]
fn ambiguous_destination_is_not_adopted() {
    let (dir, db) = (TempDir::new(), new_db());
    write_wav(&dir.0.join("old/1.wav"), 1);
    scan(&db, &dir.0);
    std::fs::remove_dir_all(dir.0.join("old")).unwrap();
    write_wav(&dir.0.join("a/1.wav"), 1);
    write_wav(&dir.0.join("b/1.wav"), 1);
    scan(&db, &dir.0);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM works"), 3);
}

#[test]
fn ambiguous_source_is_not_adopted() {
    let (dir, db) = (TempDir::new(), new_db());
    write_wav(&dir.0.join("a/1.wav"), 1);
    write_wav(&dir.0.join("b/1.wav"), 1);
    scan(&db, &dir.0);
    std::fs::remove_dir_all(dir.0.join("a")).unwrap();
    std::fs::remove_dir_all(dir.0.join("b")).unwrap();
    write_wav(&dir.0.join("new/1.wav"), 1);
    scan(&db, &dir.0);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM works"), 3);
}

#[test]
fn copied_work_is_not_adopted() {
    let (dir, db) = (TempDir::new(), new_db());
    write_wav(&dir.0.join("old/1.wav"), 1);
    scan(&db, &dir.0);
    exec(&db, "UPDATE works SET is_favorite = 1");
    write_wav(&dir.0.join("copy/1.wav"), 1);
    scan(&db, &dir.0);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM works"), 2);
    // 元の作品の情報がコピー側へ移っていないこと
    assert_eq!(text(&db, "SELECT title FROM works WHERE is_favorite = 1"), "old");
}

#[test]
fn work_on_unreachable_root_is_not_adopted() {
    let (old, new, db) = (TempDir::new(), TempDir::new(), new_db());
    write_wav(&old.0.join("work/1.wav"), 1);
    scan(&db, &old.0);
    db.lock()
        .unwrap()
        .execute("INSERT INTO library_roots VALUES ('r', ?1, 0)", [old.0.to_str().unwrap()])
        .unwrap();
    // ルートごと見えない（ドライブ未接続に相当）
    std::fs::remove_dir_all(&old.0).unwrap();
    write_wav(&new.0.join("work/1.wav"), 1);
    scan(&db, &new.0);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM works"), 2);
}

#[test]
fn unreachable_root_keeps_works() {
    let (dir, db) = (TempDir::new(), new_db());
    write_wav(&dir.0.join("work/1.wav"), 1);
    scan(&db, &dir.0);
    std::fs::remove_dir_all(&dir.0).unwrap();
    scan(&db, &dir.0);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM tracks"), 1);
}

#[test]
fn file_scan_does_not_need_db_lock() {
    let (dir, db) = (TempDir::new(), new_db());
    write_wav(&dir.0.join("work/1.wav"), 1);
    // DB がロックされていても走査は完了できる
    let _guard = db.lock().unwrap();
    assert_eq!(collect_scanned_works(&dir.0, None).len(), 1);
}
