export function FieldError({ error }: { error?: string }) {
  if (!error) return null;
  return (
    <div className="field-err" role="alert">
      {error}
    </div>
  );
}
