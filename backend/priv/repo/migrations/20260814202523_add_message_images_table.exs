defmodule Api.Repo.Migrations.AddMessageImagesTable do
  use Ecto.Migration

  def up do
    # First, drop the existing search_vector column since we'll recreate it
    execute "DROP INDEX IF EXISTS messages_search_vector_index"
    execute "ALTER TABLE messages DROP COLUMN IF EXISTS search_vector"

    # Make body nullable to support image-only messages
    alter table(:messages) do
      modify :body, :text, null: true
      add :image_id, :binary_id
    end

    # Recreate the search_vector column with coalesce to handle null body
    execute """
    ALTER TABLE messages
      ADD COLUMN search_vector tsvector
      GENERATED ALWAYS AS (to_tsvector('portuguese_unaccent', coalesce(body, ''))) STORED
    """

    # Recreate the GIN index on search_vector
    execute """
    CREATE INDEX messages_search_vector_index
      ON messages USING GIN (search_vector)
    """

    # Create message_images table
    create table(:message_images, primary_key: false) do
      add :id, :binary_id, primary_key: true

      add :message_id, references(:messages, on_delete: :delete_all, type: :binary_id),
        null: false

      add :filename, :string, null: false
      add :content_type, :string, null: false
      add :file_size, :integer, null: false
      add :image_height, :integer
      add :image_width, :integer
      timestamps(type: :utc_datetime_usec, updated_at: false)
    end

    create unique_index(:message_images, [:message_id])

    # Add foreign key constraint for image_id
    execute """
    ALTER TABLE messages
      ADD CONSTRAINT messages_image_id_fkey
      FOREIGN KEY (image_id)
      REFERENCES message_images(id)
      ON DELETE SET NULL
    """
  end

  def down do
    # Drop the foreign key constraint
    execute "ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_image_id_fkey"

    # Drop the message_images table and related indexes
    drop_if_exists index(:message_images, [:message_id])
    drop_if_exists table(:message_images)

    # Drop the search vector index and column
    execute "DROP INDEX IF EXISTS messages_search_vector_index"
    execute "ALTER TABLE messages DROP COLUMN IF EXISTS search_vector"

    # Make body non-nullable again and remove image_id column
    alter table(:messages) do
      modify :body, :text, null: false
      remove :image_id, :binary_id
    end

    # Recreate the original search_vector column
    execute """
    ALTER TABLE messages
      ADD COLUMN search_vector tsvector
      GENERATED ALWAYS AS (to_tsvector('portuguese_unaccent', body)) STORED
    """

    # Recreate the GIN index
    execute """
    CREATE INDEX messages_search_vector_index
      ON messages USING GIN (search_vector)
    """
  end
end
