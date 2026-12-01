"""Add optional daily immersion goals to languages."""

from alembic import op
import sqlalchemy as sa

revision = "0007_daily_goal"
down_revision = "0006_extension_saved"
branch_labels = depends_on = None


def upgrade():
    op.add_column("languages", sa.Column("daily_goal_minutes", sa.Integer(), nullable=True))


def downgrade():
    op.drop_column("languages", "daily_goal_minutes")
