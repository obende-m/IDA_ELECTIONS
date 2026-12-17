import { useEffect, useState, type FormEvent } from 'react';
import { Button, Field, Modal } from '../../components/ui';

export interface RenameUserModalProps {
  open: boolean;
  currentName: string;
  loading?: boolean;
  onClose: () => void;
  onConfirm: (fullName: string) => void;
}

/** Changes the name shown for an admin account. Their sign-in email and role stay the same. */
export function RenameUserModal({ open, currentName, loading, onClose, onConfirm }: RenameUserModalProps) {
  const [name, setName] = useState('');
  const trimmed = name.trim();

  useEffect(() => {
    if (open) setName(currentName);
  }, [open, currentName]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (trimmed && trimmed !== currentName) onConfirm(trimmed);
  };

  return (
    <Modal open={open} onClose={onClose} title="Edit account name">
      <form className="space-y-5" onSubmit={submit} noValidate>
        <Field
          label="Name"
          value={name}
          maxLength={100}
          placeholder="e.g. Ballotorg Admin"
          hint="Shown in the menu and the audit trail. Sign-in details stay the same."
          onChange={(e) => setName(e.target.value)}
        />
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!trimmed || trimmed === currentName} loading={loading}>
            Save name
          </Button>
        </div>
      </form>
    </Modal>
  );
}
