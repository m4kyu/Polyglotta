"""Track when the browser extension saves a vocabulary card."""
from alembic import op
import sqlalchemy as sa

revision = "0006_extension_saved"
down_revision = "0005_extension"
branch_labels = depends_on = None


def upgrade():
    op.add_column("cards", sa.Column("extension_saved_at", sa.Integer(), nullable=True))


def downgrade():
    op.drop_column("cards", "extension_saved_at")
