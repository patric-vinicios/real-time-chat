defmodule Api.Repo.Migrations.AddMessageImagesTable do
  use Ecto.Migration

  def change do
    create table(:message_images, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :message_id, references(:messages, on_delete: :delete_all, type: :binary_id), null: false
      add :filename, :string, null: false
      add :content_type, :string, null: false
      add :file_size, :integer, null: false
      add :image_height, :integer
      add :image_width, :integer
      timestamps(type: :utc_datetime_usec, updated_at: false)
    end

    create unique_index(:message_images, [:message_id])

    alter table(:messages) do
      add :image_id, references(:message_images, on_delete: :nilify_all, type: :binary_id)
    end
  end
end
