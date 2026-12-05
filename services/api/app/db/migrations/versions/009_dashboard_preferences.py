"""Preferensi intraday dan sesi penutupan yang gagal diperbarui."""
from alembic import op
import sqlalchemy as sa

revision = "009_dashboard_preferences"
down_revision = "008_price_bar_provenance"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("investment_policies", sa.Column("intraday_polling_enabled", sa.Boolean(), nullable=True))
    op.add_column("instruments", sa.Column("failed_closing_session", sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column("instruments", "failed_closing_session")
    op.drop_column("investment_policies", "intraday_polling_enabled")
