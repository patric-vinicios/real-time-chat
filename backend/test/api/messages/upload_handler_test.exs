defmodule Api.Messages.UploadHandlerTest do
  use ExUnit.Case, async: true

  alias Api.Messages.UploadHandler

  @png <<0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A>>

  describe "save_upload/2" do
    test "stores the file under the image id and reports its metadata" do
      image_id = Ecto.UUID.generate()

      assert {:ok, metadata} = UploadHandler.save_upload(image_id, upload())
      assert metadata.filename == "#{image_id}.png"
      assert metadata.content_type == "image/png"
      assert metadata.file_size == byte_size(@png)

      on_exit(fn -> UploadHandler.discard_upload(image_id) end)
    end

    test "refuses anything that is not an upload" do
      assert {:error, :invalid_upload, _} = UploadHandler.save_upload(Ecto.UUID.generate(), nil)
    end
  end

  describe "validate_upload/1" do
    test "accepts every format the API documents" do
      for content_type <- ["image/jpeg", "image/png", "image/gif", "image/webp"] do
        assert UploadHandler.validate_upload(upload(content_type: content_type)) == :ok
      end
    end

    test "refuses a format outside that list" do
      assert {:error, :invalid_format, _} =
               UploadHandler.validate_upload(upload(content_type: "application/pdf"))
    end

    test "refuses a file above 5MB" do
      assert {:error, :file_too_large, _} =
               UploadHandler.validate_upload(
                 upload(content: :binary.copy("a", 5 * 1024 * 1024 + 1))
               )
    end

    test "refuses a missing file" do
      assert {:error, :invalid_upload, _} = UploadHandler.validate_upload(%{})
    end
  end

  describe "get_upload/1" do
    test "answers not found for an id no file was ever stored under" do
      assert {:error, :not_found, _} = UploadHandler.get_upload(Ecto.UUID.generate())
    end

    test "never lets a path fragment reach the filesystem" do
      assert {:error, :not_found, _} = UploadHandler.get_upload("../../etc/passwd")
      assert {:error, :not_found, _} = UploadHandler.get_upload(:not_a_binary)
    end
  end

  describe "discard_upload/1" do
    test "removes a stored file and is a no-op for an unknown id" do
      image_id = Ecto.UUID.generate()
      {:ok, _metadata} = UploadHandler.save_upload(image_id, upload())
      assert {:ok, path} = UploadHandler.get_upload(image_id)

      assert UploadHandler.discard_upload(image_id) == :ok
      refute File.exists?(path)
      assert UploadHandler.discard_upload(image_id) == :ok
    end
  end

  defp upload(opts \\ []) do
    content = Keyword.get(opts, :content, @png)
    path = Path.join(System.tmp_dir!(), "upload-#{System.unique_integer([:positive])}")
    File.write!(path, content)
    on_exit(fn -> File.rm(path) end)

    %Plug.Upload{
      path: path,
      filename: "foto.png",
      content_type: Keyword.get(opts, :content_type, "image/png")
    }
  end
end
