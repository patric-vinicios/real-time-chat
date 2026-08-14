defmodule Api.Messages.MessageImage do
  @moduledoc """
  Image metadata for a message attachment.

  One image per message, immutable after insert. Stores filename, MIME type,
  dimensions and file size.
  """

  use Api.Schema

  alias Api.Messages.Message

  @allowed_content_types ["image/jpeg", "image/png", "image/gif", "image/webp"]
  # 5MB
  @max_file_size 5 * 1024 * 1024

  @type t :: %__MODULE__{
          id: Ecto.UUID.t() | nil,
          message_id: Ecto.UUID.t() | nil,
          message: Message.t() | Ecto.Association.NotLoaded.t() | nil,
          filename: String.t() | nil,
          content_type: String.t() | nil,
          file_size: integer() | nil,
          image_height: integer() | nil,
          image_width: integer() | nil,
          inserted_at: DateTime.t() | nil
        }

  schema "message_images" do
    belongs_to :message, Message
    field :filename, :string
    field :content_type, :string
    field :file_size, :integer
    field :image_height, :integer
    field :image_width, :integer

    timestamps(type: :utc_datetime_usec, updated_at: false)
  end

  @doc """
  Builds the changeset for a new message image.

  ## Parameters

    * `image` — the struct to build on, with `message_id` set
    * `attrs` — a map with `:filename`, `:content_type`, `:file_size`, and optional `:image_height`, `:image_width`

  ## Examples

      iex> Api.Messages.MessageImage.changeset(%Api.Messages.MessageImage{message_id: m.id}, %{filename: "photo.jpg", content_type: "image/jpeg", file_size: 12345})
      #Ecto.Changeset<valid?: true>
  """
  @spec changeset(t(), map()) :: Ecto.Changeset.t(t())
  def changeset(image, attrs \\ %{}) do
    image
    |> cast(attrs, [:filename, :content_type, :file_size, :image_height, :image_width])
    |> validate_required([:filename, :content_type, :file_size])
    |> validate_inclusion(:content_type, @allowed_content_types,
      message: "must be one of: #{Enum.join(@allowed_content_types, ", ")}"
    )
    |> validate_number(:file_size, greater_than: 0)
    |> validate_number(:file_size,
      less_than_or_equal_to: @max_file_size,
      message: "must be at most #{div(@max_file_size, 1024 * 1024)}MB"
    )
    |> foreign_key_constraint(:message_id)
  end
end
