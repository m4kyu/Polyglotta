"""Pair browser extensions and persist idempotent playback checkpoints."""
from alembic import op

revision = "0005_extension"
down_revision = "0004_sync_username"
branch_labels = depends_on = None


def upgrade():
    owner = "INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE"
    op.execute(f"""CREATE TABLE extension_codes (
        digest TEXT PRIMARY KEY, challenge TEXT NOT NULL, expires INTEGER NOT NULL,
        account_id {owner})""")
    op.execute(f"""CREATE TABLE extension_devices (digest TEXT PRIMARY KEY, account_id {owner})""")
    op.execute(f"""CREATE TABLE extension_records (
        account_id {owner}, record_id TEXT NOT NULL, revision INTEGER NOT NULL,
        seconds INTEGER NOT NULL, video TEXT NOT NULL, day TEXT NOT NULL,
        activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
        PRIMARY KEY (account_id, record_id))""")


def downgrade():
    for table in ("extension_records", "extension_devices", "extension_codes"):
        op.drop_table(table)
