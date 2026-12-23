//! Консоль: ролі, права і користувачі. Джерело правди — records (до 2026-12-23 це був localStorage браузера).
//! Ефективні права рахуються на сервері: права ролі + окремо додані − окремо забрані. Адміністратор має все.
//! Захист: зміна вимагає права users:manage, видати можна лише те, що має сам виконавець, і
//! після зміни має лишитися щонайменше один активний користувач з users:manage.

use std::collections::BTreeSet;

use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, Row, postgres::PgRow};

use super::{AppState, authorized, err, valid_actor};

/// Каталог прав; порядок і назви збігаються з console/src/auth/roles.ts.
pub const PERMISSIONS: [&str; 21] = [
    "orders:read", "customers:read", "customers:pii_reveal", "approvals:read", "approvals:decide",
    "agents:read", "agents:kb", "agents:eval", "feedback:read", "kb:read", "kb:write", "kb:reindex_all",
    "status:read", "alerts:ack", "services:restart", "backups:read", "backups:create", "backups:restore",
    "analytics:read", "audit:read", "users:manage",
];
const LOCKED_ROLE: &str = "admin";
const MANAGE: &str = "users:manage";

/// Ефективні права користувача: права ролі + додані − забрані. Адміністратор — завжди всі.
pub fn effective(role_id: &str, role_perms: &[String], add: &[String], remove: &[String]) -> Vec<String> {
    if role_id == LOCKED_ROLE {
        return PERMISSIONS.iter().map(|p| p.to_string()).collect();
    }
    let mut set: BTreeSet<&str> = role_perms.iter().map(String::as_str).collect();
    set.extend(add.iter().map(String::as_str));
    for r in remove {
        if !add.contains(r) {
            set.remove(r.as_str());
        }
    }
    PERMISSIONS.iter().filter(|p| set.contains(*p)).map(|p| p.to_string()).collect()
}

fn valid_sha(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn valid_perms(list: &[String]) -> bool {
    list.len() <= PERMISSIONS.len() && list.iter().all(|p| PERMISSIONS.contains(&p.as_str()))
}

fn valid_role_id(id: &str) -> bool {
    (1..=40).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

fn valid_role_text(title: &str, duties: &str) -> bool {
    (3..=80).contains(&title.trim().chars().count()) && (10..=1000).contains(&duties.trim().chars().count())
}

#[derive(Deserialize)]
pub struct RoleIn {
    actor_id: String,
    reason: String,
    title: String,
    duties: String,
    permissions: Vec<String>,
    mfa: bool,
}

#[derive(Deserialize)]
pub struct ActorIn {
    actor_id: String,
    reason: String,
}

#[derive(Deserialize)]
pub struct AccessIn {
    actor_id: String,
    reason: String,
    role_id: String,
    add: Vec<String>,
    remove: Vec<String>,
}

#[derive(Deserialize)]
pub struct LoginIn {
    email: String,
    password_sha256: String,
    mfa_sha256: Option<String>,
}

#[derive(Deserialize)]
pub struct PasswordIn {
    current_sha256: String,
    next_sha256: String,
}

const ROLES_SQL: &str = r#"SELECT id, title, duties, permissions, mfa, builtin, updated_by,
       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
  FROM console_roles ORDER BY builtin DESC, title"#;
const ROLE_UPDATE_SQL: &str = r#"UPDATE console_roles SET title = $2, duties = $3, permissions = $4, mfa = $5,
       updated_at = now(), updated_by = $6
 WHERE id = $1
RETURNING id, title, duties, permissions, mfa, builtin, updated_by,
       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at"#;
const ROLE_CREATE_SQL: &str = r#"INSERT INTO console_roles (id, title, duties, permissions, mfa, builtin, updated_by)
  VALUES ('custom-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), $1, $2, $3, $4, false, $5)
RETURNING id, title, duties, permissions, mfa, builtin, updated_by,
       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at"#;
const ROLE_META_SQL: &str = "SELECT builtin FROM console_roles WHERE id = $1";
const ROLE_DELETE_SQL: &str = "DELETE FROM console_roles WHERE id = $1";
const ROLE_USERS_SQL: &str = "SELECT count(*)::bigint AS n FROM console_users WHERE role_id = $1";

const USER_SELECT: &str = r#"SELECT u.id, u.name, u.email, u.role_id, u.active, u.grant_add, u.grant_remove,
       (u.mfa_sha256 IS NOT NULL) AS has_mfa, u.updated_by,
       to_char(u.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at,
       r.title AS role_title, r.mfa AS role_mfa, r.permissions AS role_permissions
  FROM console_users u JOIN console_roles r ON r.id = u.role_id"#;
const USER_ONE_SQL: &str = r#"SELECT u.id, u.name, u.email, u.role_id, u.active, u.grant_add, u.grant_remove,
       (u.mfa_sha256 IS NOT NULL) AS has_mfa, u.updated_by,
       to_char(u.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at,
       r.title AS role_title, r.mfa AS role_mfa, r.permissions AS role_permissions
  FROM console_users u JOIN console_roles r ON r.id = u.role_id WHERE u.id = $1"#;
const ACCESS_ALL_SQL: &str = r#"SELECT u.id, u.active, u.role_id, u.grant_add, u.grant_remove, r.permissions AS role_permissions
  FROM console_users u JOIN console_roles r ON r.id = u.role_id"#;
const ACCESS_UPDATE_SQL: &str = r#"UPDATE console_users SET role_id = $2, grant_add = $3, grant_remove = $4,
       updated_at = now(), updated_by = $5
 WHERE id = $1 RETURNING id"#;
const LOGIN_SQL: &str = r#"SELECT u.id, u.active, u.password_sha256, u.mfa_sha256, r.mfa AS role_mfa, r.permissions AS role_permissions,
       u.role_id, u.grant_add, u.grant_remove
  FROM console_users u JOIN console_roles r ON r.id = u.role_id WHERE lower(u.email) = $1"#;
const PASSWORD_SQL: &str = "SELECT password_sha256 FROM console_users WHERE id = $1";
const PASSWORD_SET_SQL: &str = "UPDATE console_users SET password_sha256 = $2, updated_at = now(), updated_by = $1 WHERE id = $1";

const AUDIT_SQL: &str = r#"INSERT INTO audit_events (event_id, ts, actor_type, actor_id, action, details)
  VALUES (gen_random_uuid(), now(), 'console_user', $1, $2,
          jsonb_build_object('target', $3::text, 'reason', $4::text, 'change', $5::text))"#;

fn role_json(r: &PgRow) -> Value {
    json!({
        "id": r.get::<String, _>("id"),
        "title": r.get::<String, _>("title"),
        "duties": r.get::<String, _>("duties"),
        "permissions": r.get::<Vec<String>, _>("permissions"),
        "mfa": r.get::<bool, _>("mfa"),
        "builtin": r.get::<bool, _>("builtin"),
        "updated_at": r.get::<String, _>("updated_at"),
        "updated_by": r.get::<String, _>("updated_by"),
    })
}

fn user_json(r: &PgRow) -> Value {
    let role_id: String = r.get("role_id");
    let add: Vec<String> = r.get("grant_add");
    let remove: Vec<String> = r.get("grant_remove");
    let perms = effective(&role_id, &r.get::<Vec<String>, _>("role_permissions"), &add, &remove);
    json!({
        "id": r.get::<String, _>("id"),
        "name": r.get::<String, _>("name"),
        "email": r.get::<String, _>("email"),
        "role_id": role_id,
        "role_title": r.get::<String, _>("role_title"),
        "role_mfa": r.get::<bool, _>("role_mfa"),
        "active": r.get::<bool, _>("active"),
        "has_mfa": r.get::<bool, _>("has_mfa"),
        "grants": {"add": add, "remove": remove},
        "permissions": perms,
        "updated_at": r.get::<String, _>("updated_at"),
        "updated_by": r.get::<String, _>("updated_by"),
    })
}

/// Права виконавця, якщо він активний. None — невідомий або неактивний користувач.
async fn actor_perms(conn: &mut PgConnection, actor: &str) -> Result<Option<Vec<String>>, sqlx::Error> {
    let row = sqlx::query(ACCESS_ALL_SQL).fetch_all(&mut *conn).await?;
    Ok(row.iter().find(|r| r.get::<String, _>("id") == actor).filter(|r| r.get::<bool, _>("active")).map(|r| {
        effective(
            &r.get::<String, _>("role_id"),
            &r.get::<Vec<String>, _>("role_permissions"),
            &r.get::<Vec<String>, _>("grant_add"),
            &r.get::<Vec<String>, _>("grant_remove"),
        )
    }))
}

/// Перевірка прав виконавця: може керувати доступами і не видає більше, ніж має сам.
async fn may_manage(conn: &mut PgConnection, actor: &str, grants: &[String]) -> Result<Result<(), StatusCode>, sqlx::Error> {
    let Some(perms) = actor_perms(conn, actor).await? else {
        return Ok(Err(StatusCode::FORBIDDEN));
    };
    if !perms.iter().any(|p| p == MANAGE) {
        return Ok(Err(StatusCode::FORBIDDEN));
    }
    if grants.iter().any(|g| !perms.contains(g)) {
        return Ok(Err(StatusCode::FORBIDDEN));
    }
    Ok(Ok(()))
}

/// Після зміни має лишитися хоча б один активний користувач з users:manage.
async fn managers_remain(conn: &mut PgConnection) -> Result<bool, sqlx::Error> {
    let rows = sqlx::query(ACCESS_ALL_SQL).fetch_all(&mut *conn).await?;
    Ok(rows.iter().any(|r| {
        r.get::<bool, _>("active")
            && effective(
                &r.get::<String, _>("role_id"),
                &r.get::<Vec<String>, _>("role_permissions"),
                &r.get::<Vec<String>, _>("grant_add"),
                &r.get::<Vec<String>, _>("grant_remove"),
            )
            .iter()
            .any(|p| p == MANAGE)
    }))
}

pub async fn roles_list(State(st): State<AppState>, headers: HeaderMap) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    match sqlx::query(ROLES_SQL).fetch_all(&st.pool).await {
        Ok(rows) => (StatusCode::OK, Json(json!({"roles": rows.iter().map(role_json).collect::<Vec<_>>()}))).into_response(),
        Err(_) => err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
}

pub async fn roles_create(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<RoleIn>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    if !valid_actor(&body.actor_id, &body.reason) || !valid_role_text(&body.title, &body.duties) || !valid_perms(&body.permissions) {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    let Ok(mut tx) = st.pool.begin().await else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
    };
    match may_manage(&mut *tx, &body.actor_id, &body.permissions).await {
        Ok(Ok(())) => {}
        Ok(Err(code)) => return err(code, "forbidden"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
    let row = match sqlx::query(ROLE_CREATE_SQL)
        .bind(body.title.trim())
        .bind(body.duties.trim())
        .bind(&body.permissions)
        .bind(body.mfa)
        .bind(&body.actor_id)
        .fetch_one(&mut *tx)
        .await
    {
        Ok(r) => r,
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let id: String = row.get("id");
    if sqlx::query(AUDIT_SQL)
        .bind(&body.actor_id)
        .bind("console.role.create")
        .bind(&id)
        .bind(body.reason.trim())
        .bind(format!("title={}", body.title.trim()))
        .execute(&mut *tx)
        .await
        .is_err()
        || tx.commit().await.is_err()
    {
        return err(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable");
    }
    (StatusCode::CREATED, Json(role_json(&row))).into_response()
}

pub async fn roles_update(State(st): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(body): Json<RoleIn>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    if !valid_role_id(&id) || !valid_actor(&body.actor_id, &body.reason) || !valid_role_text(&body.title, &body.duties) || !valid_perms(&body.permissions) {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    if id == LOCKED_ROLE {
        return err(StatusCode::CONFLICT, "locked_role");
    }
    let Ok(mut tx) = st.pool.begin().await else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
    };
    match may_manage(&mut *tx, &body.actor_id, &body.permissions).await {
        Ok(Ok(())) => {}
        Ok(Err(code)) => return err(code, "forbidden"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
    let row = match sqlx::query(ROLE_UPDATE_SQL)
        .bind(&id)
        .bind(body.title.trim())
        .bind(body.duties.trim())
        .bind(&body.permissions)
        .bind(body.mfa)
        .bind(&body.actor_id)
        .fetch_optional(&mut *tx)
        .await
    {
        Ok(Some(r)) => r,
        Ok(None) => return err(StatusCode::NOT_FOUND, "role_not_found"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    match managers_remain(&mut *tx).await {
        Ok(true) => {}
        Ok(false) => return err(StatusCode::CONFLICT, "last_manager"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
    if sqlx::query(AUDIT_SQL)
        .bind(&body.actor_id)
        .bind("console.role.update")
        .bind(&id)
        .bind(body.reason.trim())
        .bind(format!("permissions={}", body.permissions.len()))
        .execute(&mut *tx)
        .await
        .is_err()
        || tx.commit().await.is_err()
    {
        return err(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable");
    }
    (StatusCode::OK, Json(role_json(&row))).into_response()
}

pub async fn roles_delete(State(st): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(body): Json<ActorIn>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    if !valid_role_id(&id) || !valid_actor(&body.actor_id, &body.reason) {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    let Ok(mut tx) = st.pool.begin().await else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
    };
    match may_manage(&mut *tx, &body.actor_id, &[]).await {
        Ok(Ok(())) => {}
        Ok(Err(code)) => return err(code, "forbidden"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
    let builtin: bool = match sqlx::query(ROLE_META_SQL).bind(&id).fetch_optional(&mut *tx).await {
        Ok(Some(r)) => r.get("builtin"),
        Ok(None) => return err(StatusCode::NOT_FOUND, "role_not_found"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    if builtin {
        return err(StatusCode::CONFLICT, "builtin_role");
    }
    let n: i64 = match sqlx::query(ROLE_USERS_SQL).bind(&id).fetch_one(&mut *tx).await {
        Ok(r) => r.get("n"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    if n > 0 {
        return err(StatusCode::CONFLICT, "role_in_use");
    }
    if sqlx::query(ROLE_DELETE_SQL).bind(&id).execute(&mut *tx).await.is_err()
        || sqlx::query(AUDIT_SQL)
            .bind(&body.actor_id)
            .bind("console.role.delete")
            .bind(&id)
            .bind(body.reason.trim())
            .bind("deleted")
            .execute(&mut *tx)
            .await
            .is_err()
        || tx.commit().await.is_err()
    {
        return err(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable");
    }
    (StatusCode::OK, Json(json!({"id": id, "deleted": true}))).into_response()
}

pub async fn users_list(State(st): State<AppState>, headers: HeaderMap) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    match sqlx::query(USER_SELECT).fetch_all(&st.pool).await {
        Ok(rows) => {
            let mut users: Vec<Value> = rows.iter().map(user_json).collect();
            users.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
            (StatusCode::OK, Json(json!({"users": users}))).into_response()
        }
        Err(_) => err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
}

pub async fn user_get(State(st): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    if !valid_role_id(&id) {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    match sqlx::query(USER_ONE_SQL).bind(&id).fetch_optional(&st.pool).await {
        Ok(Some(r)) => (StatusCode::OK, Json(user_json(&r))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "user_not_found"),
        Err(_) => err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
}

pub async fn access_set(State(st): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(body): Json<AccessIn>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    if !valid_role_id(&id) || !valid_actor(&body.actor_id, &body.reason) || !valid_role_id(&body.role_id)
        || !valid_perms(&body.add) || !valid_perms(&body.remove)
    {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    let Ok(mut tx) = st.pool.begin().await else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
    };
    match may_manage(&mut *tx, &body.actor_id, &body.add).await {
        Ok(Ok(())) => {}
        Ok(Err(code)) => return err(code, "forbidden"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
    // Право, додане окремо, не може бути одночасно забраним: залишаємо додане.
    let remove: Vec<String> = body.remove.iter().filter(|p| !body.add.contains(p)).cloned().collect();
    let role_exists = sqlx::query("SELECT 1 FROM console_roles WHERE id = $1").bind(&body.role_id).fetch_optional(&mut *tx).await;
    match role_exists {
        Ok(Some(_)) => {}
        Ok(None) => return err(StatusCode::NOT_FOUND, "role_not_found"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
    match sqlx::query(ACCESS_UPDATE_SQL)
        .bind(&id)
        .bind(&body.role_id)
        .bind(&body.add)
        .bind(&remove)
        .bind(&body.actor_id)
        .fetch_optional(&mut *tx)
        .await
    {
        Ok(Some(_)) => {}
        Ok(None) => return err(StatusCode::NOT_FOUND, "user_not_found"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
    match managers_remain(&mut *tx).await {
        Ok(true) => {}
        Ok(false) => return err(StatusCode::CONFLICT, "last_manager"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
    let change = format!("role={};add={};remove={}", body.role_id, body.add.join(","), remove.join(","));
    let user = match sqlx::query(USER_ONE_SQL).bind(&id).fetch_one(&mut *tx).await {
        Ok(r) => user_json(&r),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    if sqlx::query(AUDIT_SQL)
        .bind(&body.actor_id)
        .bind("console.user.access")
        .bind(&id)
        .bind(body.reason.trim())
        .bind(change)
        .execute(&mut *tx)
        .await
        .is_err()
        || tx.commit().await.is_err()
    {
        return err(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable");
    }
    (StatusCode::OK, Json(user)).into_response()
}

/// Вхід: email + SHA-256 пароля (+ SHA-256 коду другого фактора, якщо роль його вимагає).
/// Однакова відповідь для невірного email і пароля; неактивний користувач отримує 403 лише після вірного пароля.
pub async fn login(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<LoginIn>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let email = body.email.trim().to_lowercase();
    if !(3..=254).contains(&email.len()) || !email.contains('@') || !valid_sha(&body.password_sha256)
        || body.mfa_sha256.as_deref().is_some_and(|m| !valid_sha(m))
    {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    let row = match sqlx::query(LOGIN_SQL).bind(&email).fetch_optional(&st.pool).await {
        Ok(Some(r)) => r,
        Ok(None) => return err(StatusCode::UNAUTHORIZED, "invalid_credentials"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    if row.get::<String, _>("password_sha256") != body.password_sha256 {
        return err(StatusCode::UNAUTHORIZED, "invalid_credentials");
    }
    if !row.get::<bool, _>("active") {
        return err(StatusCode::FORBIDDEN, "user_inactive");
    }
    if row.get::<bool, _>("role_mfa") {
        let stored: Option<String> = row.get("mfa_sha256");
        let Some(stored) = stored else {
            return err(StatusCode::FORBIDDEN, "mfa_not_configured");
        };
        match body.mfa_sha256 {
            None => return err(StatusCode::UNAUTHORIZED, "mfa_required"),
            Some(code) if code != stored => return err(StatusCode::UNAUTHORIZED, "invalid_mfa"),
            Some(_) => {}
        }
    }
    let id: String = row.get("id");
    // Вхід фіксуємо в аудиті; помилка аудиту не блокує вхід, бо журнал — не умова доступу.
    let _ = sqlx::query(AUDIT_SQL)
        .bind(&id)
        .bind("console.login")
        .bind(&id)
        .bind("sign-in")
        .bind("ok")
        .execute(&st.pool)
        .await;
    match sqlx::query(USER_ONE_SQL).bind(&id).fetch_one(&st.pool).await {
        Ok(r) => (StatusCode::OK, Json(user_json(&r))).into_response(),
        Err(_) => err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
}

pub async fn password_set(State(st): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(body): Json<PasswordIn>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    if !valid_role_id(&id) || !valid_sha(&body.current_sha256) || !valid_sha(&body.next_sha256) {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    if body.current_sha256 == body.next_sha256 {
        return err(StatusCode::BAD_REQUEST, "same_password");
    }
    let Ok(mut tx) = st.pool.begin().await else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
    };
    match sqlx::query(PASSWORD_SQL).bind(&id).fetch_optional(&mut *tx).await {
        Ok(Some(r)) if r.get::<String, _>("password_sha256") == body.current_sha256 => {}
        Ok(Some(_)) => return err(StatusCode::UNAUTHORIZED, "invalid_credentials"),
        Ok(None) => return err(StatusCode::NOT_FOUND, "user_not_found"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
    if sqlx::query(PASSWORD_SET_SQL).bind(&id).bind(&body.next_sha256).execute(&mut *tx).await.is_err()
        || sqlx::query(AUDIT_SQL)
            .bind(&id)
            .bind("console.user.password")
            .bind(&id)
            .bind("self-service")
            .bind("password changed")
            .execute(&mut *tx)
            .await
            .is_err()
        || tx.commit().await.is_err()
    {
        return err(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable");
    }
    (StatusCode::OK, Json(json!({"id": id, "changed": true}))).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn admin_has_every_permission_regardless_of_role_rows() {
        let all = effective("admin", &[], &[], &s(&["users:manage"]));
        assert_eq!(all.len(), PERMISSIONS.len());
    }

    #[test]
    fn grants_add_and_remove_on_top_of_role() {
        let role = s(&["orders:read", "kb:read"]);
        let eff = effective("analyst", &role, &s(&["audit:read"]), &s(&["kb:read"]));
        assert!(eff.contains(&"orders:read".to_string()));
        assert!(eff.contains(&"audit:read".to_string()));
        assert!(!eff.contains(&"kb:read".to_string()));
    }

    #[test]
    fn an_explicit_add_wins_over_remove() {
        let eff = effective("x", &[], &s(&["kb:read"]), &s(&["kb:read"]));
        assert_eq!(eff, s(&["kb:read"]));
    }

    #[test]
    fn sha_and_permission_and_role_ids_are_checked() {
        assert!(valid_sha(&"a".repeat(64)));
        assert!(!valid_sha(&"A".repeat(64)));
        assert!(!valid_sha("abc"));
        assert!(valid_perms(&s(&["kb:read"])));
        assert!(!valid_perms(&s(&["root:all"])));
        assert!(valid_role_id("kb_curator"));
        assert!(!valid_role_id("Bad Role"));
    }
}
