defmodule Api.Messages.UploadHandler do
  @moduledoc """
  Handles image file storage and retrieval for message attachments.

  Images are stored in `priv/uploads/` with UUID-based filenames. Dimensions
  are extracted during validation for client layout purposes.
  """

  @allowed_mimes ["image/jpeg", "image/png", "image/gif", "image/webp"]
  # 5MB
  @max_size 5 * 1024 * 1024
  @upload_dir Path.expand("priv/uploads", Application.app_dir(:api))

  @type upload_result :: {:ok, map()} | {:error, atom(), String.t()}

  @doc """
  Validates and stores an uploaded image file.

  Returns a map with image metadata: filename, content_type, file_size, image_height, image_width.
  """
  @spec save_upload(String.t(), map()) :: upload_result()
  def save_upload(message_id, upload) do
    with :ok <- validate_upload(upload),
         :ok <- ensure_upload_dir(),
         {:ok, metadata} <- extract_metadata(upload),
         {:ok, filename} <- store_file(message_id, upload),
         {:ok, metadata} <- extract_dimensions(metadata) do
      {:ok, Map.put(metadata, :filename, filename)}
    else
      error -> error
    end
  end

  @doc """
  Retrieves an image file by image ID.

  Returns the file path on success, or an error if the image does not exist.
  """
  @spec get_upload(String.t()) :: {:ok, String.t()} | {:error, atom(), String.t()}
  def get_upload(image_id) when is_binary(image_id) do
    # Find any file with this image_id as the name (before extension)
    case File.ls(@upload_dir) do
      {:ok, files} ->
        case Enum.find(files, &String.starts_with?(&1, image_id)) do
          nil -> {:error, :not_found, "Image not found"}
          filename -> {:ok, Path.join(@upload_dir, filename)}
        end

      {:error, _} ->
        {:error, :not_found, "Image not found"}
    end
  end

  @doc """
  Validates the uploaded file for format and size constraints.
  """
  @spec validate_upload(map()) :: :ok | upload_result()
  def validate_upload(%{"path" => path, "content_type" => content_type}) do
    with true <-
           content_type in @allowed_mimes or
             {:error, :invalid_format, "Image format not supported"},
         {:ok, stat} <- File.stat(path),
         true <- stat.size <= @max_size or {:error, :file_too_large, "Image exceeds 5MB limit"} do
      :ok
    else
      error -> error
    end
  end

  def validate_upload(_), do: {:error, :invalid_upload, "Missing required upload fields"}

  # Private helpers

  defp ensure_upload_dir do
    case File.mkdir_p(@upload_dir) do
      :ok ->
        :ok

      {:error, reason} ->
        {:error, :write_error, "Could not create upload directory: #{inspect(reason)}"}
    end
  end

  defp extract_metadata(%{"filename" => filename, "content_type" => content_type, "path" => path}) do
    with {:ok, stat} <- File.stat(path) do
      {:ok,
       %{
         content_type: content_type,
         file_size: stat.size,
         image_height: nil,
         image_width: nil,
         original_filename: filename
       }}
    else
      {:error, reason} ->
        {:error, :read_error, "Could not read file metadata: #{inspect(reason)}"}
    end
  end

  defp store_file(message_id, %{"path" => source_path, "content_type" => content_type}) do
    ext = mime_to_ext(content_type)
    filename = "#{message_id}#{ext}"
    dest_path = Path.join(@upload_dir, filename)

    case File.cp(source_path, dest_path) do
      :ok -> {:ok, filename}
      {:error, reason} -> {:error, :write_error, "Could not save file: #{inspect(reason)}"}
    end
  end

  defp extract_dimensions(metadata) do
    # For now, we don't extract dimensions automatically.
    # This can be enhanced with :mogrify or similar later.
    {:ok, metadata}
  end

  defp mime_to_ext("image/jpeg"), do: ".jpg"
  defp mime_to_ext("image/png"), do: ".png"
  defp mime_to_ext("image/gif"), do: ".gif"
  defp mime_to_ext("image/webp"), do: ".webp"
  defp mime_to_ext(_), do: ".bin"
end
