defmodule Api.Messages.UploadHandler do
  @moduledoc """
  Image file storage and retrieval for message attachments.

  Files are named after the image id they belong to, so a lookup never trusts a
  client-supplied filename. Plug removes the temporary file it wrote when the
  request ends, so the bytes are copied out before the response is sent.
  """

  @allowed_mimes ["image/jpeg", "image/png", "image/gif", "image/webp"]
  @max_size 5 * 1024 * 1024

  @type error :: {:error, atom(), String.t()}

  @doc """
  Validates and stores an uploaded image file.

  Returns the metadata to persist alongside the message: `:filename`,
  `:content_type` and `:file_size`.
  """
  @spec save_upload(String.t(), Plug.Upload.t()) :: {:ok, map()} | error()
  def save_upload(image_id, %Plug.Upload{} = upload) do
    with :ok <- validate_upload(upload),
         :ok <- ensure_upload_dir(),
         {:ok, metadata} <- extract_metadata(upload),
         {:ok, filename} <- store_file(image_id, upload) do
      {:ok, Map.put(metadata, :filename, filename)}
    end
  end

  def save_upload(_image_id, _upload), do: {:error, :invalid_upload, "Missing the image file"}

  @doc """
  Resolves an image id to the file that holds its bytes.

  The id is cast as a UUID first, so nothing that could name a path reaches the
  filesystem, and the answer is a name the directory listing produced.
  """
  @spec get_upload(term()) :: {:ok, String.t()} | error()
  def get_upload(image_id) when is_binary(image_id) do
    with {:ok, uuid} <- Ecto.UUID.cast(image_id),
         {:ok, files} <- File.ls(upload_dir()),
         filename when is_binary(filename) <- Enum.find(files, &image_file?(&1, uuid)) do
      {:ok, Path.join(upload_dir(), filename)}
    else
      _ -> {:error, :not_found, "Image not found"}
    end
  end

  def get_upload(_image_id), do: {:error, :not_found, "Image not found"}

  @doc """
  Removes the file stored for `image_id`, if any.
  """
  # sobelow_skip ["Traversal.FileModule"]
  # `get_upload/1` resolves the path from the upload directory's own listing.
  @spec discard_upload(String.t()) :: :ok
  def discard_upload(image_id) do
    with {:ok, path} <- get_upload(image_id) do
      File.rm(path)
    end

    :ok
  end

  @doc """
  Checks the declared format and the size of an uploaded file.
  """
  @spec validate_upload(Plug.Upload.t()) :: :ok | error()
  def validate_upload(%Plug.Upload{path: path, content_type: content_type})
      when is_binary(path) and is_binary(content_type) do
    cond do
      content_type not in @allowed_mimes ->
        {:error, :invalid_format, "Image format not supported"}

      file_size(path) > @max_size ->
        {:error, :file_too_large, "Image exceeds 5MB limit"}

      true ->
        :ok
    end
  end

  def validate_upload(_upload), do: {:error, :invalid_upload, "Missing the image file"}

  # Resolved per call, so a deployment can mount the directory elsewhere.
  defp upload_dir do
    Application.get_env(:api, :uploads_dir) || Application.app_dir(:api, "priv/uploads")
  end

  defp image_file?(filename, image_id), do: Path.rootname(filename) == image_id

  # sobelow_skip ["Traversal.FileModule"]
  # The directory comes from configuration, never from a request.
  defp ensure_upload_dir do
    case File.mkdir_p(upload_dir()) do
      :ok ->
        :ok

      {:error, reason} ->
        {:error, :write_error, "Could not create upload directory: #{inspect(reason)}"}
    end
  end

  defp extract_metadata(%Plug.Upload{content_type: content_type, path: path}) do
    case File.stat(path) do
      {:ok, stat} ->
        {:ok, %{content_type: content_type, file_size: stat.size}}

      {:error, reason} ->
        {:error, :read_error, "Could not read file metadata: #{inspect(reason)}"}
    end
  end

  # sobelow_skip ["Traversal.FileModule"]
  # Source is Plug's temporary file; the destination is a server-generated UUID.
  defp store_file(image_id, %Plug.Upload{path: source_path, content_type: content_type}) do
    filename = image_id <> extension_for(content_type)

    case File.cp(source_path, Path.join(upload_dir(), filename)) do
      :ok -> {:ok, filename}
      {:error, reason} -> {:error, :write_error, "Could not save file: #{inspect(reason)}"}
    end
  end

  defp file_size(path) do
    case File.stat(path) do
      {:ok, stat} -> stat.size
      {:error, _} -> 0
    end
  end

  # Derived from the validated MIME type, never from the supplied filename.
  defp extension_for("image/jpeg"), do: ".jpg"
  defp extension_for("image/png"), do: ".png"
  defp extension_for("image/gif"), do: ".gif"
  defp extension_for("image/webp"), do: ".webp"
end
