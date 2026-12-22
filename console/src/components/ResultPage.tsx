import { Link } from "react-router-dom";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

// Замість порожнього екрана: пояснення для 403 і 404 з поверненням на головну.
export function ResultPage({ status, title, description }: { status: string; title: string; description?: string }) {
  return (
    <div className="grid min-h-svh place-items-center p-6">
      <Card className="w-full max-w-md text-center">
        <CardHeader>
          <p className="text-sm font-medium text-muted-foreground">{status}</p>
          <CardTitle className="text-xl">{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <CardContent>
          <Link to="/" className={buttonVariants()}>На головну</Link>
        </CardContent>
      </Card>
    </div>
  );
}
