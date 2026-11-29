'use client';

// ============================================================
// /pending-invite — escape hatch when an invite-path user has
// no invite_token left in metadata (or landed without /join).
// They must either open a fresh invite link or explicitly start
// their own workspace — never silently become a trial owner.
// ============================================================

import { useCallback, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2, UsersRound } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { createClient } from '@/lib/supabase/client';

export default function PendingInvitePage() {
  const t = useTranslations('PendingInvitePage');
  const [converting, setConverting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const handleStartOwnWorkspace = useCallback(async () => {
    setConverting(true);
    try {
      const res = await fetch('/api/account/convert-invite-pending', {
        method: 'POST',
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        toast.error(payload.error || t('convertFailed'));
        setConverting(false);
        return;
      }
      window.location.href = '/dashboard';
    } catch (err) {
      console.error('[pending-invite] convert error:', err);
      toast.error(t('convertFailed'));
      setConverting(false);
    }
  }, [t]);

  const handleSignOut = useCallback(async () => {
    setSigningOut(true);
    try {
      await createClient().auth.signOut();
      window.location.href = '/login';
    } catch (err) {
      console.error('[pending-invite] sign-out error:', err);
      setSigningOut(false);
    }
  }, []);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md border-border bg-card">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
            <UsersRound className="h-6 w-6 text-primary" />
          </div>
          <CardTitle className="text-xl text-foreground">{t('title')}</CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('body')}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <Button
            disabled={converting}
            onClick={handleStartOwnWorkspace}
            className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
          >
            {converting ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                {t('startingWorkspace')}
              </>
            ) : (
              t('startOwnWorkspace')
            )}
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            {t('startOwnWorkspaceHint')}
          </p>
          <Button
            variant="outline"
            disabled={signingOut}
            onClick={handleSignOut}
            className="w-full border-border text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {signingOut ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                {t('signOut')}
              </>
            ) : (
              t('signOut')
            )}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
